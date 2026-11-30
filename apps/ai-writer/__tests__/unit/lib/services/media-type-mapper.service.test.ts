import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { MediaTypeMapperService } from '@/lib/services/media-type-mapper.service';

/**
 * getLabel のフォールバック (2026-11-30)。媒体の値は revolution が先に増やし、templates の YAML が後から
 * ラベルを足すので、その間に英語の slug が本文 (`{{メディアタイプ_label}}`) に出ないことを固定する。
 */
describe('MediaTypeMapperService.getLabel', () => {
  let dir: string;
  let mapper: MediaTypeMapperService;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-type-mapper-'));
    const configPath = path.join(dir, 'media-type-mapping.yaml');
    fs.writeFileSync(
      configPath,
      [
        'version: "1.0.0"',
        'last_updated: "2026-11-30"',
        'media_type_mappings:',
        '  anime:',
        '    label: "アニメ"',
        '    character_separator: "、"',
      ].join('\n'),
    );
    mapper = new MediaTypeMapperService(configPath);
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('YAML のラベルを使う', () => {
    expect(mapper.getLabel('anime')).toBe('アニメ');
  });

  it('YAML にラベルが無い値は、§6.2 の対訳を使う (英語の slug を出さない)', () => {
    expect(mapper.getLabel('musician')).toBe('ミュージシャン');
    expect(mapper.getLabel('tv_program')).toBe('テレビ番組');
  });

  it('どちらにも無い値はそのまま返す', () => {
    expect(mapper.getLabel('unknown')).toBe('unknown');
  });
});
