import { describe, expect, it } from '@jest/globals';

import {
  NO_VISION_READS,
  describeVisionReads,
  describeUnconfirmedCharacters,
  describeVisionReadsForPr,
  usedVisionReads,
} from '@/lib/services/vision-api/vision-reads';

describe('vision-reads', () => {
  it('usedVisionReads: どれか 1 つでも 1 以上なら使った', () => {
    expect(usedVisionReads(NO_VISION_READS)).toBe(false);
    expect(usedVisionReads({ ...NO_VISION_READS, characters: 1 })).toBe(true);
  });

  it('describeVisionReads: 0 の物を書かずに並べる', () => {
    expect(describeVisionReads({ menu: 11, goods: 6, novelty: 0, characters: 11 })).toBe(
      'メニュー 11 品・グッズ 6 件・キャラクター名 11 人',
    );
    expect(describeVisionReads({ menu: 0, goods: 0, novelty: 3, characters: 0 })).toBe('ノベルティ 3 件');
  });

  it('describeVisionReadsForPr: 使った時だけ、画像と照らす注意を引用の段落で返す', () => {
    const note = describeVisionReadsForPr({ menu: 2, goods: 0, novelty: 0, characters: 0 });

    expect(note).toMatch(/^> 👁️ \*\*画像から読んだ品目があります\*\* \(Vision: メニュー 2 品\)。/);
    expect(note.endsWith('\n\n')).toBe(true);
    expect(describeVisionReadsForPr(NO_VISION_READS)).toBe('');
    expect(describeVisionReadsForPr(undefined)).toBe('');
  });

  it('describeVisionReadsForPr: 未確認の名前があれば、名前を挙げた行を足す', () => {
    const note = describeVisionReadsForPr({ ...NO_VISION_READS, characters: 2, unconfirmedCharacters: ['人物X', '人物Y'] });

    expect(note).toContain('>\n> ⚠️ **名前の辞書にも公式の文章にも無いキャラクター名**: `人物X`、`人物Y`。');
    expect(note.endsWith('\n\n')).toBe(true);
  });

  it('describeVisionReadsForPr: 辞書の名前に寄せた組があれば、元の名前と寄せた先を挙げた行を足す', () => {
    const note = describeVisionReadsForPr({
      ...NO_VISION_READS,
      characters: 2,
      correctedCharacters: [
        { from: '人物乙', to: '人物甲' },
        { from: '人物丙', to: '人物甲' },
      ],
    });

    expect(note).toContain('>\n> ⚠️ **辞書の 1 字違いの名前に寄せた、画像から読んだキャラクター名**: `人物乙` → `人物甲`、`人物丙` → `人物甲`。');
    expect(note).not.toContain('名前の辞書にも公式の文章にも無い');
    expect(note.endsWith('\n\n')).toBe(true);
  });

  it('describeVisionReadsForPr: 画像から読んだ名前の改行・バッククォートで本文を崩さない', () => {
    const note = describeVisionReadsForPr({ ...NO_VISION_READS, characters: 1, unconfirmedCharacters: ['人物\n## X`@user'] });

    expect(note).toContain('**: `人物 ## X @user`。');
    expect(note).not.toContain('\n## X');
  });

  it('describeUnconfirmedCharacters: 無ければ undefined', () => {
    expect(describeUnconfirmedCharacters({})).toBeUndefined();
    expect(describeUnconfirmedCharacters({ unconfirmedCharacters: [] })).toBeUndefined();
    expect(describeUnconfirmedCharacters({ unconfirmedCharacters: ['人物X'] })).toBe('人物X');
  });
});
