#!/usr/bin/env bash
# staging と production の取り込みの結果を、Slack の 1 通にまとめる
# (.github/workflows/ingest-occurrences.yml の notify job から呼ばれる)。ネットワークには出ない。
#
# 環境ごとの文面は ingest-result-message.sh が組み立てる。この script は、動いた環境ごとに
# それを呼び、送る物があった環境の文面をつなげる。1 回の取り込みで 2 通届かないようにするため
# (未解決の人手キューは記事のマージのたびに届くので、環境ごとに送ると同じ件が 2 通になる)。
#
# 入力 (env):
#   DRY_RUN                    true なら送らない
#   <ENV>_RESULT               needs.<env>.result (success / failure / cancelled / skipped)。<ENV> は STAGING / PRODUCTION
#   <ENV>_INGEST_OUTCOME       取り込みの step の結果 (composite action の出力)
#   <ENV>_QUEUE_ACTIONABLE / <ENV>_QUEUE_WARNINGS / <ENV>_QUEUE_BREAKDOWN  人手のキューの件数と内訳
#   PRODUCTION_PLANNED         production に書く予定だった実行か (true / false)
#
# 出力 ($GITHUB_OUTPUT):
#   notify (true|false)、text / body
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

texts=()
bodies=()

# ingest-result-message.sh の出力 (key=value と、body<<EOF_BODY の複数行) から値を読む
read_output() {
  local file="$1" key="$2"
  if [[ "${key}" == "body" ]]; then
    awk '/^body<<EOF_BODY$/{f=1;next} /^EOF_BODY$/{f=0} f' "${file}"
  else
    sed -n "s/^${key}=//p" "${file}" | head -n 1
  fi
}

for env_name in staging production; do
  prefix="$(printf '%s' "${env_name}" | tr '[:lower:]' '[:upper:]')"
  result_var="${prefix}_RESULT"
  result="${!result_var:-}"
  outcome_var="${prefix}_INGEST_OUTCOME"
  outcome="${!outcome_var:-}"
  # 動かなかった環境 (手で片方だけを選んだ・staging の失敗で production を止めた) は文面を作らない。
  # 取り込みの前に cancelled になった環境も送らない: 記事を続けてマージすると、待っていた書き込みの job は
  # 後の書き込みの run に置き換えられて cancelled になる (concurrency の既定)。後の run が全件を取り込むので、
  # 対応は要らない。取り込みが止まった時は、composite の timeout で failure になって届く
  if [[ -z "${result}" || "${result}" == "skipped" ]]; then
    continue
  fi
  if [[ "${result}" == "cancelled" && ( -z "${outcome}" || "${outcome}" == "skipped" ) ]]; then
    continue
  fi
  # job の結果を ingest-result-message.sh の JOB_STATUS の形 (success / failure / cancelled) にする
  job_status="${result}"
  output_file="${tmp_dir}/${env_name}"
  : > "${output_file}"
  actionable_var="${prefix}_QUEUE_ACTIONABLE"
  warnings_var="${prefix}_QUEUE_WARNINGS"
  breakdown_var="${prefix}_QUEUE_BREAKDOWN"
  GITHUB_OUTPUT="${output_file}" \
    JOB_STATUS="${job_status}" \
    INGEST_OUTCOME="${outcome}" \
    DRY_RUN="${DRY_RUN}" \
    QUEUE_ACTIONABLE="${!actionable_var:-}" \
    QUEUE_WARNINGS="${!warnings_var:-}" \
    QUEUE_BREAKDOWN="${!breakdown_var:-}" \
    TARGET="${env_name}" \
    bash "${script_dir}/ingest-result-message.sh"
  if [[ "$(read_output "${output_file}" notify)" == "true" ]]; then
    texts+=("$(read_output "${output_file}" text)")
    bodies+=("*${env_name}*"$'\n'"$(read_output "${output_file}" body)")
  fi
done

# staging が失敗して production を止めた時は、production に書いていないことも伝える。
# staging の文面が無い時 (取り込みの後の step だけが落ち、キューも無い) も、これだけで送る
if [[ "${DRY_RUN}" != "true" && "${PRODUCTION_PLANNED:-false}" == "true" \
      && "${PRODUCTION_RESULT:-}" == "skipped" \
      && ( "${STAGING_RESULT:-}" == "failure" \
           || ( "${STAGING_RESULT:-}" == "cancelled" \
                && ( "${STAGING_INGEST_OUTCOME:-}" == "cancelled" || "${STAGING_INGEST_OUTCOME:-}" == "success" ) ) ) ]]; then
  if (( ${#texts[@]} == 0 )); then
    texts+=("⚠️ staging の取り込みの job が成功しなかったため、production には取り込んでいません")
  fi
  bodies+=("*production*: staging が成功しなかったため、本番には書き込んでいない。staging を直してから target=both で再実行する")
fi

if (( ${#texts[@]} == 0 )); then
  echo "notify=false" >> "${GITHUB_OUTPUT}"
  exit 0
fi

text="${texts[0]}"
if (( ${#texts[@]} > 1 )); then
  text+=" / ${texts[1]}"
fi
{
  echo "notify=true"
  echo "text=${text}"
  echo "body<<EOF_BODY"
  first=true
  for body in "${bodies[@]}"; do
    if [[ "${first}" != "true" ]]; then echo; fi
    first=false
    echo "${body}"
  done
  echo "EOF_BODY"
} >> "${GITHUB_OUTPUT}"
