/**
 * 一覧に無い作品・会場の下書きを作り、templates に PR を出す (2026-12-06、BOSS 決定は omt #429 のプラン)。
 *
 * 記事 PR ごとに 1 本。記事 PR より先に作り、記事 PR の本文にリンクを書く。
 * - dry-run と、GitHub App の設定 (`TEMPLATES_APP_*`) が無い環境では、PR を作らずに下書きの中身をログに出す
 * - 失敗しても記事 PR は作る (記事 PR の本文に失敗を書き、呼び出し元が Sentry に送る)
 *
 * 記事 PR は public な revolution に出るので、記事 PR の本文には作品・会場の名前 (記事に書いてある物) と
 * 下書きの PR のリンクだけを書き、slug (一覧の中身) は書かない。
 */
import type { Octokit } from '@octokit/rest';

import { createDraftPr, DRAFT_BRANCH_PREFIX, getBaseSha, listOpenDraftFiles, readDraftFiles } from '../github/templates-draft-pr';
import type { TemplatesAppConfig } from '../github/templates-app-config';
import {
  buildDraftEntries,
  buildDraftFiles,
  buildDraftPrText,
  DRAFT_FILE_PATHS,
  filterDraft,
  isEmptyDraft,
  type DraftContext,
  type DraftFiles,
} from './build-masters-draft';
import type { UnknownMasters } from './find-unknown-masters';
import { resolveDraftSlugs, type GenerateSlug } from './resolve-draft-slugs';

export type MastersDraftOutcome =
  | { kind: 'none' }
  /** PR を作らずにログに出した (dry-run か、設定が無い) */
  | { kind: 'logged'; reason: 'dry-run' | 'no-config'; names: string[] }
  | { kind: 'opened'; url: string; existing: boolean; names: string[] }
  /** main か開いている下書きの PR に、もう全部ある */
  | { kind: 'already'; names: string[] }
  /** 同じ記事の下書きの PR が前に閉じられている */
  | { kind: 'closed-before'; names: string[] }
  | { kind: 'failed'; error: unknown; names: string[] };

export interface RunMastersDraftParams {
  unknown: UnknownMasters;
  context: DraftContext;
  dryRun: boolean;
  config: TemplatesAppConfig | null;
  generateSlug: GenerateSlug;
  dictionaryNames: Iterable<string>;
  /** PR を作らない時に、手元の templates (同期済みのコピー) のファイルを読む */
  readLocalFiles: () => DraftFiles;
  /** GitHub App の Octokit を作る (`templates-app-client.ts` は使う時に動的に import するため Promise) */
  createClient: (config: TemplatesAppConfig) => Promise<Octokit>;
  log?: (line: string) => void;
}

function namesOf(unknown: Pick<UnknownMasters, 'works' | 'venues'>): string[] {
  return [...unknown.works.map((work) => work.name), ...unknown.venues.map((venue) => venue.label)];
}

export async function runMastersDraft(params: RunMastersDraftParams): Promise<MastersDraftOutcome> {
  const { unknown, context, config } = params;
  const log = params.log ?? ((line: string) => console.log(line));
  if (isEmptyDraft(unknown)) return { kind: 'none' };
  const names = namesOf(unknown);

  try {
    const { draft, failed } = await resolveDraftSlugs(unknown, {
      generateSlug: params.generateSlug,
      dictionaryNames: params.dictionaryNames,
    });
    for (const { name, reason } of failed) log(`⚠️ 下書きの slug を作れなかった: ${name} (${reason})`);

    if (params.dryRun || config === null) {
      const local = params.readLocalFiles();
      const filtered = filterDraft(draft, local, []);
      const { title, body } = buildDraftPrText(filtered, context);
      // 足す先のファイルに入ることも確かめる (入らなければ例外)
      const entries = buildDraftEntries(filtered, context);
      buildDraftFiles(entries, local);
      log(`🌱 下書きの PR (${params.dryRun ? 'dry-run' : 'TEMPLATES_APP_* が無い'} のため作らない): ${title}\n${body}`);
      for (const [key, lines] of Object.entries(entries)) {
        log(`--- ${DRAFT_FILE_PATHS[key as keyof typeof DRAFT_FILE_PATHS]} に足す行\n${lines.join('\n')}`);
      }
      return { kind: 'logged', reason: params.dryRun ? 'dry-run' : 'no-config', names };
    }

    const octokit = await params.createClient(config);
    const baseSha = await getBaseSha(octokit);
    const [current, openDrafts] = await Promise.all([readDraftFiles(octokit, baseSha), listOpenDraftFiles(octokit)]);
    const filtered = filterDraft(draft, current, openDrafts);
    if (isEmptyDraft(filtered)) return { kind: 'already', names };

    const files = buildDraftFiles(buildDraftEntries(filtered, context), current);
    const { title, body } = buildDraftPrText(filtered, context);
    const result = await createDraftPr(octokit, {
      branch: `${DRAFT_BRANCH_PREFIX}${context.eventType}-${context.postId}`,
      title,
      body,
      commitMessage: `🌱 feat(masters): draft unknown works and venues (${context.eventType}/${context.postId})`,
      files: Object.fromEntries(
        Object.entries(files).map(([key, text]) => [DRAFT_FILE_PATHS[key as keyof typeof DRAFT_FILE_PATHS], text]),
      ),
      baseSha,
    });
    if (result.kind === 'closed-before') return { kind: 'closed-before', names };
    log(`🌱 下書きの PR${result.existing ? ' (前の実行で作った物)' : ''}: ${result.url}`);
    return { kind: 'opened', url: result.url, existing: result.existing, names };
  } catch (error) {
    return { kind: 'failed', error, names };
  }
}

/** 記事 PR の本文に足す節 (public。名前とリンクだけを書く)。書く物が無ければ空文字 */
export function describeMastersDraftForArticlePr(outcome: MastersDraftOutcome): string {
  if (outcome.kind === 'none') return '';
  const list = outcome.names.map((name) => `- ${name}`).join('\n');
  const head = '## 🌱 作品と会場の一覧に無い物\n\n';
  switch (outcome.kind) {
    case 'opened':
      return `${head}${list}\n\n一覧への下書きの PR: ${outcome.url}${outcome.existing ? ' (前の実行で作った物)' : ''}。先にマージすると、取り込みがこの記事の作品・会場を一覧から引けます。\n\n`;
    case 'logged':
      return `${head}${list}\n\n下書きの PR は作っていません (${outcome.reason === 'dry-run' ? 'dry-run' : 'GitHub App の設定が無い'})。\n\n`;
    case 'already':
      return `${head}${list}\n\nどれも一覧か、開いている下書きの PR にもうあります。\n\n`;
    case 'closed-before':
      return `${head}${list}\n\nこの記事の下書きの PR は前に閉じられているため、作り直していません。\n\n`;
    case 'failed':
      return `${head}${list}\n\n> ⚠️ 下書きの PR を作れませんでした。一覧に手で足すか、記事を作り直してください。\n\n`;
  }
}
