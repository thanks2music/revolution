#!/usr/bin/env bash
# 記事 PR の Preview の結果から、PR のコメントと Slack 通知の中身を組み立てる
# (.github/workflows/vercel-preview.yml から呼ばれる)。ネットワークには出ない。
#
# 入力 (env):
#   STATE          Preview の状態: READY / ERROR / CANCELED (build) / CREATE_FAILED (Vercel が断った) /
#                  UNREADABLE (Vercel から読めなかった) / TIMEOUT (15 分で終わらなかった)
#   PREVIEW_URL    READY の時の Preview の URL (https://<host>。branch の URL)
#   INSPECT_URL    Vercel のデプロイの画面の URL (無くてもよい)
#   PR_TITLE       PR のタイトル。末尾の /<post_id> から記事の URL を作る (無ければ Preview のトップを出す)
#   PR_URL         PR の URL
#   HEAD_SHA       Preview にした commit
#   UPDATED        true なら、この PR で前にも Preview を知らせた (文面を「更新」にする)
#   COMMENT_FILE   PR のコメントの本文 (Markdown) を書き出すファイル
#   BODY_FILE      Slack の補足 (mrkdwn) を書き出すファイル
#
# 出力 ($GITHUB_OUTPUT):
#   text           Slack の要約 (外部由来の値を含まない)
#
# PR のコメントは 1 件だけにして上書きする。1 行目の目印でコメントを探し、2 行目の目印で
# 「前に READY を知らせたか」を見分ける (失敗で上書きしても、2 行目は残す)
set -euo pipefail
: "${COMMENT_FILE:?COMMENT_FILE is required}"
: "${BODY_FILE:?BODY_FILE is required}"

MARKER='<!-- article-preview -->'
DEPLOYED_MARKER='<!-- article-preview:deployed -->'

state="${STATE:-}"
updated="${UPDATED:-false}"
short_sha="$(printf '%s' "${HEAD_SHA:-}" | grep -oE '^[0-9a-f]{7}' || true)"

# 値は形を確かめてから使う (コメントと Slack のリンクに入るため)
# post_id の形は apps/ai-writer/lib/github/update-mdx-pr.ts の POST_ID と同じ
post_id="$(printf '%s' "${PR_TITLE:-}" | grep -oE '/[0-9a-z]{10,26}$' | tr -d '/' || true)"
preview_url=''
if [[ "${PREVIEW_URL:-}" =~ ^https://[a-z0-9.-]+$ ]]; then preview_url="${PREVIEW_URL}"; fi
inspect_url=''
if [[ "${INSPECT_URL:-}" =~ ^https://vercel\.com/[A-Za-z0-9._/-]+$ ]]; then inspect_url="${INSPECT_URL}"; fi
pr_url=''
if [[ "${PR_URL:-}" =~ ^https://github\.com/[A-Za-z0-9._/-]+/pull/([0-9]+)$ ]]; then pr_url="${PR_URL}"; pr_number="${BASH_REMATCH[1]}"; fi

# 記事のページ。post_id が読めない時は Preview のトップを出し、名前もそう書く
article_url=''
link_label='記事'
if [ -n "${preview_url}" ]; then
  if [ -n "${post_id}" ]; then
    article_url="${preview_url}/articles/${post_id}"
  else
    article_url="${preview_url}"
    link_label='Preview のトップ (タイトルから記事を特定できなかった)'
  fi
fi

if [ "${state}" = "READY" ] && [ -z "${article_url}" ]; then
  # READY なのに URL が無いのは、呼び出し側の誤り。知らせずに止める
  echo "::error::READY なのに Preview の URL が無い (または形が違う)"
  exit 1
fi

# Slack の要約と、コメントの状態の行
case "${state}" in
  READY)
    if [ "${updated}" = "true" ]; then
      text='🔄 AI ライターの記事の Preview 環境が更新されました。ご確認よろしくお願いいたします。'
    else
      text='📝 AI ライターの記事が Preview 環境にデプロイされました。ご確認よろしくお願いいたします。'
    fi
    status_line="✅ Preview ができました (commit ${short_sha:-?})"
    ;;
  TIMEOUT)
    text='⏳ AI ライターの記事の Preview が、15 分待っても準備できませんでした (Vercel)'
    status_line="⏳ 15 分待っても Preview の準備が終わりませんでした (commit ${short_sha:-?})。Vercel で状態を確かめてください"
    ;;
  UNREADABLE)
    text='⚠️ AI ライターの記事の Preview の状態を、Vercel から読めませんでした'
    status_line="⚠️ Vercel から Preview の状態を読めませんでした (commit ${short_sha:-?})。Actions のログと Vercel で確かめてください"
    ;;
  CREATE_FAILED)
    text='❌ AI ライターの記事の Preview を作れませんでした (Vercel)'
    status_line="❌ Vercel が Preview の作成を受け付けませんでした (commit ${short_sha:-?})。Actions のログを確かめてください"
    ;;
  *)
    text='❌ AI ライターの記事の Preview を作れませんでした (Vercel)'
    status_line="❌ Preview を作れませんでした: $(printf '%s' "${state:-unknown}" | tr -cd 'A-Z_' | head -c 20) (commit ${short_sha:-?})"
    ;;
esac
echo "text=${text}" >> "${GITHUB_OUTPUT}"

# --- PR のコメント (Markdown) ---
{
  echo "${MARKER}"
  if [ "${state}" = "READY" ] || [ "${updated}" = "true" ]; then echo "${DEPLOYED_MARKER}"; fi
  echo '### 記事の Preview'
  echo
  echo "${status_line}"
  echo
  if [ -n "${article_url}" ]; then echo "- ${link_label}: ${article_url}"; fi
  if [ -n "${inspect_url}" ]; then echo "- Vercel のデプロイ: ${inspect_url}"; fi
  if [ -n "${article_url}" ]; then
    echo
    echo 'Preview は Vercel の認証で守られています。Vercel にログインしたブラウザで開いてください。'
  fi
  echo
  echo '<sub>新しい Preview ができるたびに、このコメントを書き換えます (.github/workflows/vercel-preview.yml)。</sub>'
} > "${COMMENT_FILE}"

# --- Slack の補足 (mrkdwn)。URL は形を確かめた物だけなので、エスケープは PR のタイトルだけ ---
title="$(printf '%s' "${PR_TITLE:-}" | tr -d '\r\n' | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')"
parts=()
if [ -n "${article_url}" ]; then parts+=("*${link_label}*: <${article_url}|Preview を開く>"); fi
if [ -n "${pr_url}" ]; then parts+=("*PR*: <${pr_url}|#${pr_number}> ${title}"); fi
if [ "${state}" != "READY" ] && [ -n "${inspect_url}" ]; then parts+=("*Vercel*: <${inspect_url}|デプロイの画面>"); fi
body=''
for part in "${parts[@]}"; do
  if [ -n "${body}" ]; then body="${body} · "; fi
  body="${body}${part}"
done
printf '%s' "${body}" > "${BODY_FILE}"
