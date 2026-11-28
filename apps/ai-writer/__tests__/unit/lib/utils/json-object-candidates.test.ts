/**
 * Layer 1: 答えの文章から JSON のオブジェクトの候補を取り出す (omt #409)。
 */

import { extractJsonObjectCandidates } from '@/lib/utils/json-object-candidates';

describe('extractJsonObjectCandidates', () => {
  it('JSON の後に説明文と直した JSON が続いても、2 つを別々に取り出す (2026-11-29 の実例の形)', () => {
    const text = [
      '{"should_generate": true, "official_urls": ["a", "b"]}',
      '',
      'ただし、上記の b は除外すべきである。修正版を以下に示す。',
      '',
      '{"should_generate": true, "official_urls": ["a"]}',
    ].join('\n');

    expect(extractJsonObjectCandidates(text)).toEqual([
      { should_generate: true, official_urls: ['a', 'b'] },
      { should_generate: true, official_urls: ['a'] },
    ]);
  });

  it('文字列の中の括弧とエスケープした引用符を数えない', () => {
    const text = '前置き {"a": "}{ \\" }", "b": {"c": 1}} 後書き';
    expect(extractJsonObjectCandidates(text)).toEqual([{ a: '}{ " }', b: { c: 1 } }]);
  });

  it('コードフェンスの中の JSON も取り出す', () => {
    expect(extractJsonObjectCandidates('```json\n{"x": 1}\n```')).toEqual([{ x: 1 }]);
  });

  it('JSON ではない括弧 ({{変数}} など) は飛ばして、次を探す', () => {
    expect(extractJsonObjectCandidates('{{作品名}} を入れる。{"x": 1}')).toEqual([{ x: 1 }]);
  });

  it('閉じていない { が説明文にあっても、後ろの JSON を探す', () => {
    expect(extractJsonObjectCandidates('結果 (use { for blocks):\n```json\n{"a":1}\n```')).toEqual([{ a: 1 }]);
  });

  it('説明文の { と } が本物の JSON を挟んでいても、内側の JSON を取り出す', () => {
    expect(extractJsonObjectCandidates('メモ: { を含む\n```json\n{"a":1}\n```\n説明 } 終わり')).toEqual([{ a: 1 }]);
  });

  it('取り出せた JSON の内側のオブジェクトは、別の候補にしない', () => {
    expect(extractJsonObjectCandidates('{"x": {"b": 2}}')).toEqual([{ x: { b: 2 } }]);
  });

  it('閉じていない JSON や配列は候補にしない', () => {
    expect(extractJsonObjectCandidates('[1, 2] {"x": ')).toEqual([]);
  });
});
