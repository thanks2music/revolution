/**
 * キャラクター名の辞書の読み込み (Layer 2: 一時ディレクトリのファイル) と、引ける形にする処理 (Layer 1)。
 *
 * 作品名・人物名は架空の物 (本物の辞書は private の Templates にあり、CI には無い)
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  characterNameKey,
  loadCharacterMaster,
  parseCharacterMaster,
} from '@/lib/services/character-master';

const YAML = `
works:
  - slugs: [work-a, work-a-season-2]
    characters:
      - name: 山田太郎
        aliases: [太郎, Taro Yamada]
      - name: 鈴木 花子
        aliases: [花子]
  - slugs: [work-b]
    characters:
      - name: 佐藤一郎
`;

describe('characterNameKey', () => {
  it('空白・中黒・全角半角・大文字小文字の揺れを無視する', () => {
    expect(characterNameKey('Taro Yamada')).toBe(characterNameKey('ｔａｒｏ　yamada'));
    expect(characterNameKey('鈴木・花子')).toBe(characterNameKey('鈴木 花子'));
  });
});

describe('parseCharacterMaster', () => {
  it('作品の slug ごとに、照合用の形 → 正しい表記の表を作る (続編の slug も同じ表)', () => {
    const index = parseCharacterMaster(YAML);
    const a = index.get('work-a')!;
    expect(index.get('work-a-season-2')).toBe(a);
    expect(a.get(characterNameKey('太郎'))).toBe('山田太郎');
    expect(a.get(characterNameKey('TARO YAMADA'))).toBe('山田太郎');
    expect(a.get(characterNameKey('鈴木花子'))).toBe('鈴木 花子');
    expect(index.get('work-b')!.get(characterNameKey('太郎'))).toBeUndefined();
  });

  it('works が空なら空の表', () => {
    expect(parseCharacterMaster('works:\n').size).toBe(0);
    expect(parseCharacterMaster('').size).toBe(0);
    expect(parseCharacterMaster('# まだ作品が無い\n').size).toBe(0);
  });

  it('同じ作品の中で 1 つの名前が 2 人に当たれば止める', () => {
    expect(() =>
      parseCharacterMaster('works:\n  - slugs: [work-a]\n    characters:\n      - { name: 源一, aliases: [源] }\n      - { name: 源二, aliases: [源] }\n'),
    ).toThrow('"源" が 源一 と 源二 の 2 人に当たります');
  });

  it('1 つの slug が 2 つの作品に載れば止める', () => {
    expect(() =>
      parseCharacterMaster('works:\n  - slugs: [work-a]\n    characters: [{ name: 人物A }]\n  - slugs: [work-a]\n    characters: [{ name: 人物B }]\n'),
    ).toThrow('slug "work-a" が 2 つの作品 (works) に載っています');
  });

  it('形が違えば、場所を挙げて止める', () => {
    expect(() => parseCharacterMaster('works:\n  - slugs: [Work-A]\n    characters: []\n')).toThrow(/works\.0\.slugs\.0/);
  });
});

describe('loadCharacterMaster', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
  const tempFile = (text?: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'character-master-'));
    dirs.push(dir);
    const file = path.join(dir, 'character-master.yaml');
    if (text !== undefined) fs.writeFileSync(file, text);
    return file;
  };

  it('ファイルが無ければ null (名前をそろえない)', () => {
    expect(loadCharacterMaster(tempFile())).toBeNull();
  });

  it('ファイルを読み、表を返す', () => {
    expect(loadCharacterMaster(tempFile(YAML))?.get('work-b')?.get(characterNameKey('佐藤一郎'))).toBe('佐藤一郎');
  });

  it('形が違えば、ファイルのパスを挙げて止める', () => {
    const file = tempFile('works: [1]\n');
    expect(() => loadCharacterMaster(file)).toThrow(file);
  });
});
