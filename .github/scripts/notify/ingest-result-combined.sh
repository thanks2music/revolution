#!/usr/bin/env bash
# staging と production の取り込みの文面を、Slack の 1 通にまとめる
# (.github/workflows/ingest-occurrences.yml の notify job から呼ばれる)。ネットワークには出ない。
#
# 環境ごとの文面は、各環境の job が ingest-result-message.sh で作り、job の出力で渡す。この script は
# それをつなぐだけ。1 回の取り込みで 2 通届かないようにするため (未解決の人手キューは記事のマージのたびに
# 届くので、環境ごとに送ると同じ件が 2 通になる)。
#
# 入力 (env)。<ENV> は STAGING / PRODUCTION:
#   <ENV>_RESULT       needs.<env>.result (success / failure / cancelled / skipped)
#   <ENV>_NOTIFY       その環境の文面を送るか (true / false)。文面の step が動かなかった時は空
#   <ENV>_TEXT / <ENV>_BODY  その環境の文面
#   PRODUCTION_PLANNED production に書く予定だった実行か (true / false)
#
# 出力 ($GITHUB_OUTPUT):
#   notify (true|false)、text / body
set -euo pipefail

texts=()
bodies=()

add_env() {
  local name="$1" result="$2" notify="$3" text="$4" body="$5"
  if [[ "${notify}" == "true" ]]; then
    texts+=("${text}")
    bodies+=("*${name}*"$'\n'"${body}")
  elif [[ "${result}" == "failure" && -z "${notify}" ]]; then
    # job は失敗したのに文面の step まで進まなかった (checkout の失敗など)。黙らずに失敗だけを伝える
    texts+=("❌ occurrence の取り込みの job が失敗しました (${name})")
    bodies+=("*${name}*"$'\n''*対応*: ログで失敗した step を確かめる')
  fi
  # 待っている間に後の run に置き換えられた job (cancelled で文面なし) は、後の run が全件を取り込むので送らない
}

add_env staging "${STAGING_RESULT:-}" "${STAGING_NOTIFY:-}" "${STAGING_TEXT:-}" "${STAGING_BODY:-}"
add_env production "${PRODUCTION_RESULT:-}" "${PRODUCTION_NOTIFY:-}" "${PRODUCTION_TEXT:-}" "${PRODUCTION_BODY:-}"

# staging が成功せずに production を止めた時は、production に書いていないことも伝える
# (staging が失敗した時と、取り込みの途中で止まって文面がある時。置き換えられただけの時は伝えない)
if [[ "${PRODUCTION_PLANNED:-false}" == "true" && "${PRODUCTION_RESULT:-}" == "skipped" \
      && ( "${STAGING_RESULT:-}" == "failure" || "${STAGING_NOTIFY:-}" == "true" ) ]]; then
  if (( ${#texts[@]} == 0 )); then
    texts+=("⚠️ staging の取り込みの job が成功しなかったため、production には取り込んでいません")
  fi
  bodies+=("*production*: staging が成功しなかったため、本番には書き込んでいない。staging を直してから target=both で再実行する")
fi

if (( ${#texts[@]} == 0 )); then
  echo "notify=false" >> "${GITHUB_OUTPUT}"
  exit 0
fi

printf -v text '%s / ' "${texts[@]}"
{
  echo "notify=true"
  echo "text=${text% / }"
  echo "body<<EOF_BODY"
  printf '%s\n' "${bodies[0]}"
  for body in "${bodies[@]:1}"; do printf '\n%s\n' "${body}"; done
  echo "EOF_BODY"
} >> "${GITHUB_OUTPUT}"
