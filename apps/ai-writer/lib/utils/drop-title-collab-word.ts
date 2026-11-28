/**
 * タイトルが文字数の上限を超えた時、足した「コラボ」を外す (Layer 1、純粋関数)。
 *
 * Templates の `pipeline/3-title.yaml` は、文字数に余裕がある時だけ「コラボ」を足し
 * (「より開催」→「よりコラボ開催」、「カフェ in」→「コラボカフェ in」)、40 文字を超えたら
 * 「よりコラボ開催」→「より開催」と縮める手順を決めている。LLM は文字数を数え違えて、
 * 縮めずに上限を超えた案を出すことがある (Claude で 41 文字。omt #409)。
 * その手順を機械的に当てる安全網で、上限に収まっているタイトルには触れない。
 *
 * @param title - LLM が生成したタイトル (開催地の置き換え後)
 * @param maxLength - タイトルの上限の文字数
 * @returns 縮めたタイトル。縮める所が無いか、上限に収まっていれば入力のまま
 */
export function dropTitleCollabWord(title: string, maxLength: number): string {
  if (title.length <= maxLength) return title;

  // YAML の順 (末尾の短縮が先)。どちらか 1 つで収まれば、もう片方は残す
  let shortened = title.replace('よりコラボ開催', 'より開催');
  if (shortened.length > maxLength) shortened = shortened.replace('コラボカフェ in', 'カフェ in');
  return shortened;
}
