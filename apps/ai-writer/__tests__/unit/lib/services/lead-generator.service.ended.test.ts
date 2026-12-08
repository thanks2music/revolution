/**
 * Layer 1: the lead of an event that had ended when the article was written (`ended_rewrites` in 01-lead.yaml).
 *
 * The rewrites use neutral fixtures, not the Templates' wording. The generator test copies the synced lead YAML
 * and swaps in its own `ended_rewrites`, so it does not depend on what the Templates write.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';

import {
  applyEndedRewrites,
  LeadGeneratorService,
  readLeadEndedRewrites,
  readLeadSectionYaml,
  type LeadGeneratorInput,
} from '@/lib/services/lead-generator.service';
import { MediaFormResolverService } from '@/lib/services/media-form-resolver.service';
import { MediaTypeMapperService } from '@/lib/services/media-type-mapper.service';
import { TextPlaceholderReplacerService } from '@/lib/services/text-placeholder-replacer.service';

const templatesDir = path.join(__dirname, '../../../../templates');
const syncedLeadYaml = path.join(templatesDir, 'collabo-cafe/sections/01-lead.yaml');
const mediaTypeMappingYaml = path.join(templatesDir, 'config/media-type-mapping.yaml');

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lead-ended-'));
}

/** A lead YAML with only the fields the loader checks, plus `extra` */
function writeMinimalLead(extra: Record<string, unknown>): string {
  const file = path.join(tmpDir(), '01-lead.yaml');
  fs.writeFileSync(
    file,
    yaml.dump({ section: { id: 'lead', name: 'lead', version: '1.0.0', order: 1 }, templates: { t: 'x' }, ...extra })
  );
  return file;
}

describe('applyEndedRewrites', () => {
  it('applies every rewrite in order, replacing every occurrence', () => {
    expect(
      applyEndedRewrites('A will happen. B will happen.', [
        { from: 'will happen', to: 'happened' },
        { from: 'A ', to: 'X ' },
      ])
    ).toBe('X happened. B happened.');
  });

  it('a later rewrite sees the result of an earlier one', () => {
    expect(
      applyEndedRewrites('開催Xされる。', [
        { from: 'Xされる', to: 'Yされる' },
        { from: 'Yされる。', to: 'Yされた。' },
      ])
    ).toBe('開催Yされた。');
  });

  it('leaves text that no rewrite matches as it is', () => {
    expect(applyEndedRewrites('nothing to do', [{ from: 'absent', to: 'x' }])).toBe('nothing to do');
  });
});

describe('readLeadSectionYaml (ended_rewrites)', () => {
  it('accepts a file without ended_rewrites (only an ended event needs them)', () => {
    expect(readLeadSectionYaml(writeMinimalLead({})).ended_rewrites).toBeUndefined();
  });

  it.each([
    ['not a list', { from: 'a', to: 'b' }],
    ['an entry that is not an object', ['a']],
    ['an empty from', [{ from: '', to: 'b' }]],
    ['a missing to', [{ from: 'a' }]],
    ['a non-string to', [{ from: 'a', to: 1 }]],
  ])('rejects ended_rewrites with %s', (_, value) => {
    expect(() => readLeadSectionYaml(writeMinimalLead({ ended_rewrites: value }))).toThrow(/ended_rewrites/);
  });
});

describe('readLeadEndedRewrites', () => {
  it('returns the rewrites', () => {
    const rewrites = [{ from: 'will happen', to: 'happened' }];
    expect(readLeadEndedRewrites(writeMinimalLead({ ended_rewrites: rewrites }))).toEqual(rewrites);
  });

  it.each([
    ['missing', {}],
    ['empty', { ended_rewrites: [] }],
  ])('throws, asking to sync the Templates, when they are %s', (_, extra) => {
    expect(() => readLeadEndedRewrites(writeMinimalLead(extra))).toThrow(/ended_rewrites[\s\S]*sync:templates/);
  });
});

// 同期済みの Templates は gitignore されていて CI に無い (ci.yml が lead-generator.service.test.ts を除くのと同じ理由)
const describeWithSyncedTemplates = fs.existsSync(syncedLeadYaml) ? describe : describe.skip;

describeWithSyncedTemplates('LeadGeneratorService (ended)', () => {
  /**
   * The synced lead YAML with `ended_rewrites` replaced (or removed when null), and with one neutral template
   * (`lead_generic`, no conditions) so that the test does not depend on the Templates' wording
   */
  function serviceWith(rewrites: Array<{ from: string; to: string }> | null): LeadGeneratorService {
    const doc = yaml.load(fs.readFileSync(syncedLeadYaml, 'utf-8')) as Record<string, unknown>;
    if (rewrites === null) delete doc.ended_rewrites;
    else doc.ended_rewrites = rewrites;
    doc.conditions = [];
    doc.templates = { lead_generic: '{{store.name}}で、期間限定のコラボカフェが開かれる。' };
    const file = path.join(tmpDir(), '01-lead.yaml');
    fs.writeFileSync(file, yaml.dump(doc));
    return new LeadGeneratorService({
      mediaFormResolver: new MediaFormResolverService(mediaTypeMappingYaml),
      mediaTypeMapper: new MediaTypeMapperService(mediaTypeMappingYaml),
      textReplacer: new TextPlaceholderReplacerService(),
      yamlPath: file,
      configDir: path.join(templatesDir, 'config'),
    });
  }

  const input = (ended?: boolean): LeadGeneratorInput => ({
    works: [{ title: 'ワークA', is_primary: true }],
    store: { name: 'カフェB' },
    開催期間: { 開始: { 年: '2026年', 日付: '5月1日' }, 終了: { 年: '2026年', 日付: '6月30日', 未定: false } },
    ...(ended === undefined ? {} : { ended }),
  });

  it('rewrites the template wording, not the values filled in, when the event has ended', async () => {
    // The store name contains the phrase too: it must stay as it is
    const service = serviceWith([{ from: '開かれる', to: '開かれた' }]);
    const store = { name: '夢が開かれる店' };
    const plain = await service.generate({ ...input(false), store });
    const ended = await service.generate({ ...input(true), store });

    expect(plain.fallbackReason).toBeUndefined();
    expect(plain.leadMdx).toContain('夢が開かれる店で、期間限定のコラボカフェが開かれる。');
    expect(ended.leadMdx).toContain('夢が開かれる店で、期間限定のコラボカフェが開かれた。');
  });

  it('rewriteTemplatesForEnded rewrites every string of a template config and keeps its shape', () => {
    const config = { a: 'X will.', b: ['will'], c: { d: 'will', e: 1 } };
    expect(serviceWith([{ from: 'will', to: 'did' }]).rewriteTemplatesForEnded(config)).toEqual({
      a: 'X did.',
      b: ['did'],
      c: { d: 'did', e: 1 },
    });
  });

  it('does not rewrite, nor need the rewrites, when the event has not ended', async () => {
    const service = serviceWith(null);
    await expect(service.generate(input())).resolves.toEqual(expect.objectContaining({ leadMdx: expect.any(String) }));
  });

  it('throws, asking to sync the Templates, when the event has ended and the rewrites are missing', async () => {
    await expect(serviceWith(null).generate(input(true))).rejects.toThrow(/sync:templates/);
  });

  it('rewriteForEnded rewrites a paragraph built outside the generator (the second paragraph)', () => {
    expect(serviceWith([{ from: 'will', to: 'did' }]).rewriteForEnded('It will.')).toBe('It did.');
  });
});
