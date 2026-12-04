/**
 * Title Generation Service
 * YAML テンプレートを使用してコラボカフェ記事のタイトルを生成するサービス
 *
 * @description
 * マルチプロバイダー対応済み（2025-12-07）
 * AI_PROVIDER環境変数でプロバイダーを切り替え可能
 */

import {
  TitleGenerationRequest,
  TitleGenerationResult,
} from '@/lib/types/title-generation';
import { YamlTemplateLoaderService } from './yaml-template-loader.service';
import { createAiProvider } from '@/lib/ai/factory/ai-factory';
import type { AiProvider } from '@/lib/ai/providers/ai-provider.interface';
import type { MergedModularTemplate } from '@/lib/types/modular-template';
import { shouldSuppressInlinePromptDump } from '@/lib/ai/observability/ai-call-recorder';
import { enforceTitleCityLabel } from '@/lib/utils/enforce-title-city-label';
import { dropTitleCollabWord } from '@/lib/utils/drop-title-collab-word';
import { titleHasLocation } from '@/lib/utils/title-location';
import { PIPELINE_PROMPTS } from './pipeline-prompts';
import { fillTemplate } from './section-renderers';
import { TitleResponseSchema } from '@revolution/schemas/title-response';
import type { TokenUsage } from '@revolution/schemas/ai-provider-response';
import { zodToOpenAiSchema } from '@/lib/utils/zod-to-openai-schema';
import { parseJson, sumUsage } from '@/lib/services/subpage-extraction.service';

/** タイトルの文字数の下限と上限 (上限の根拠は generateTitle 内の ★ を参照) */
const TITLE_MIN_LENGTH = 28;
const TITLE_MAX_LENGTH = 40;

/** 応答の形 (`{ title, _reasoning }`) を provider に強制する */
const TITLE_RESPONSE_SCHEMA = zodToOpenAiSchema(TitleResponseSchema, 'TitleResponse');

/** 応答を読む時の形。`_reasoning` はデバッグ用なので、無くても読む */
const TITLE_RESPONSE_PARSER = TitleResponseSchema.partial({ _reasoning: true });

/**
 * 1 記事で LLM を呼ぶ回数の上限 (最初の 1 回 + 作り直し 1 回)。
 * 応答を読めない・文字数を満たさない時に作り直し、それでもだめなら {@link TitleGenerationError} を投げる
 */
const MAX_ATTEMPTS = 2;

/**
 * タイトルを作れなかった (応答を読めない・文字数を満たさない状態が {@link MAX_ATTEMPTS} 回続いた)。
 * 呼び出し側が費用を記録できるよう、全回の usage を合算して持つ
 */
export class TitleGenerationError extends Error {
  constructor(
    message: string,
    readonly model: string | undefined,
    readonly usage: TokenUsage | undefined,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = 'TitleGenerationError';
  }
}

/** 応答を読めなかった (1 回分の失敗。作り直しの対象) */
class TitleParseError extends Error {
  constructor(cause: unknown) {
    super(`タイトルの応答を読めない: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'TitleParseError';
  }
}

/**
 * タイトル生成サービス
 */
export class TitleGenerationService {
  private templateLoader: YamlTemplateLoaderService;
  private aiProvider: AiProvider;
  /** モジュール化テンプレートID */
  private readonly templateId = 'collabo-cafe';
  /** パイプラインID */
  private readonly pipelineId = PIPELINE_PROMPTS.title.pipelineId;

  constructor(templateLoader?: YamlTemplateLoaderService, aiProvider?: AiProvider) {
    this.templateLoader = templateLoader || new YamlTemplateLoaderService();
    this.aiProvider = aiProvider || createAiProvider();
  }

  /**
   * RSS記事からタイトルを生成
   * @param request タイトル生成リクエスト
   * @returns 生成されたタイトル
   */
  async generateTitle(
    request: TitleGenerationRequest
  ): Promise<TitleGenerationResult> {
    // 失敗した時も呼び出し側が費用を記録できるよう、try の外で持つ
    let usage: TokenUsage | undefined;
    let model: string | undefined;
    try {
      console.log('[TitleGeneration] タイトル生成開始:', request.rss_title);

      // モジュール化YAMLテンプレートを読み込み
      const template = await this.templateLoader.loadModularTemplate(
        this.templateId,
        this.pipelineId,
        { includeSections: false } // タイトル生成ではセクション不要
      );

      // プロンプトを構築（YAMLテンプレート全体を含む）
      const prompt = this.buildPrompt(template, request);

      // デバッグ: 送信プロンプトをログ出力
      if (
        process.env.DEBUG_TITLE_PROMPT === 'true' &&
        !shouldSuppressInlinePromptDump('title-generation')
      ) {
        console.log('\n[TitleGeneration] ========== 送信プロンプト全文 ==========');
        console.log(prompt);
        console.log('[TitleGeneration] ========== プロンプト終了 ==========\n');
      }

      // 記事を作った時点で終わっていたイベントは、上限を設けない (2026-11-27 BOSS 決定)。
      // 開始日の代わりに年付きの期間を書くので長くなり、40 字に収まらず記事を作れなかった。下限はそのまま
      const maxLength = request.endedPeriod ? Number.POSITIVE_INFINITY : TITLE_MAX_LENGTH;
      const lengthLabel = request.endedPeriod ? `${TITLE_MIN_LENGTH}文字以上` : `${TITLE_MIN_LENGTH}〜${TITLE_MAX_LENGTH}文字`;

      let lastFailure = '';
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        // AI Provider経由でAPI呼び出し（マルチプロバイダー対応）
        const response = await this.aiProvider.sendMessage(prompt, {
          stepId: 'title-generation',
          maxTokens: 800, // JSON形式 + reasoning のため増加
          temperature: 0.7, // 創造性と正確性のバランス (作り直しで別の案が出る)
          responseFormat: 'json',
          responseSchema: TITLE_RESPONSE_SCHEMA,
          // Claude は low だと「作品名を省略しない」を優先して文字数の上限を超え、2 回とも失敗した (omt #409)
          claudeEffort: 'medium',
        });
        usage = sumUsage([usage, response.usage]); // 作り直した回の費用も記録する
        model = response.model;

        let parsed: { title: string; _reasoning?: string };
        try {
          parsed = this.parseResponse(response.content);
        } catch (error) {
          lastFailure = error instanceof Error ? error.message : String(error);
          console.warn(`[TitleGeneration] ${lastFailure} (${attempt}/${MAX_ATTEMPTS} 回目)`);
          continue;
        }
        const { title: rawTitle, _reasoning } = parsed;

        // 開催地は確定値を強制する (プロンプトは確率的にしか守られないための安全網)。ただし、タイトルの場所の確定値を
        // そのまま含むタイトルには当てない (「・」を含む会場名を都市の並びと見て、都市に置き換えてしまうため)
        const location = request.extractedTitleLocation;
        // primary だけを見る: 予備の都市の形は都市の確定値そのものなので、そろえる処理を通してよい
        const keepsLocation = location !== undefined && rawTitle.includes(location.primary);
        const withCity = keepsLocation ? rawTitle : enforceTitleCityLabel(rawTitle, request.extractedCityLabel, maxLength);
        if (withCity !== rawTitle) {
          console.warn(`[TitleGeneration] 開催地を確定値へ置き換えました: ${rawTitle} → ${withCity}`);
        }
        // 上限を超えていれば、YAML の手順どおり足した「コラボ」を外す (LLM が文字数を数え違えるための安全網)
        const title = dropTitleCollabWord(withCity, maxLength);
        if (title !== withCity) {
          console.warn(`[TitleGeneration] 上限を超えたため「コラボ」を外しました: ${withCity} → ${title}`);
        }

        // 場所の部分は確定値をそのまま使わせる (one-more-time #418)。LLM が店舗名を都市に短縮したり、別の会場名を書いたりしたら作り直す
        if (location && !titleHasLocation(title, location)) {
          lastFailure = `タイトルが場所の確定値（${location.primary}${location.fallback ? ` か ${location.fallback}` : ''}）を含んでいません「${title}」`;
          console.warn(`[TitleGeneration] ${lastFailure} (${attempt}/${MAX_ATTEMPTS} 回目)`);
          continue;
        }

        // タイトルの文字数を検証
        const length = this.countCharacters(title);
        // ★ S1-d Phase 3 で 42 → 40 に是正。従来は 3 箇所で上限が食い違っていた:
        //   - 本 service: 42
        //   - 3-title.yaml の短縮ラダー: 40 を目標に短縮
        //   - CI (generate-article-index.test.ts): 40 超で **fail**
        //   41-42 文字は service では valid なのに CI で落ちる状態だった。
        //   実害の出る CI 側 (SEO 由来の 40) に合わせる。
        //   作った時点で終わっていたイベントは上限を設けない (上の maxLength。CI も isEndedWhenPublished で除く。2026-11-27)
        const is_valid = length >= TITLE_MIN_LENGTH && length <= maxLength;

        console.log('[TitleGeneration] タイトル生成完了:', {
          title,
          length,
          is_valid,
          attempt,
          recommended: length >= 32 && length <= 36,
        });

        // デバッグモード時は reasoning を表示
        //
        // ★ プロンプト全文と同じ理由で抑止する。`_reasoning` は応答の一部であり、
        //   recorder が有効なら `responseText` として JSONL に丸ごと残っている。
        //   出力は小さいが「情報が二重に出る」経路をここだけ残す理由がない
        //   (claude[bot] 指摘 2026-08-12)。
        if (
          process.env.DEBUG_TITLE_PROMPT === 'true' &&
          !shouldSuppressInlinePromptDump('title-generation') &&
          _reasoning
        ) {
          console.log('\n[TitleGeneration] === タイトル生成理由 ===');
          console.log(_reasoning);
          console.log('[TitleGeneration] === 理由終了 ===\n');
        }

        // 返すのは文字数を満たしたタイトルだけなので is_valid は常に true (型の互換のために残す)
        if (is_valid) {
          return { title, length, is_valid, _reasoning, model, usage };
        }

        // ★ 文字数を外れたタイトルは使わない (2026-11-18 BOSS 決定)。以前は警告だけで記事に使っており、
        //   応答の形が崩れた時に「[」がタイトルと画像の alt に入った。41 字以上は記事一覧の生成 (CI) でも落ちる (終わったイベントを除く)
        lastFailure = `タイトルが文字数制約（${lengthLabel}）を満たしていません: ${length}文字「${title}」`;
        console.warn(`[TitleGeneration] ${lastFailure} (${attempt}/${MAX_ATTEMPTS} 回目)`);
      }

      throw new TitleGenerationError(`タイトル生成失敗: ${lastFailure}`, model, usage);
    } catch (error) {
      if (error instanceof TitleGenerationError) throw error;
      console.error('[TitleGeneration] タイトル生成エラー:', error);
      // 2 回目の呼び出しで provider が失敗しても、1 回目の費用を落とさない
      throw new TitleGenerationError(
        `タイトル生成失敗: ${error instanceof Error ? error.message : 'Unknown error'}`,
        model,
        usage,
        { cause: error }
      );
    }
  }

  /**
   * プロンプトを構築
   * @param template モジュール化YAMLテンプレート
   * @param request リクエストデータ
   * @returns 完成したプロンプト
   */
  private buildPrompt(
    template: MergedModularTemplate,
    request: TitleGenerationRequest
  ): string {
    // YAMLテンプレートのルール定義をプロンプトに含める
    const rulesSection = this.buildRulesSection(template, !!request.extractedCityLabel, !!request.extractedTitleLocation);

    // 抽出済みデータセクション（detail-extraction step で抽出済みの情報がある場合）
    const extractedDataSection = this.buildExtractedDataSection(request, this.buildEndedEventNote(template, request));

    // 最終プロンプトを構築
    return `${template.prompts[PIPELINE_PROMPTS.title.promptKey]}

${rulesSection}

---

## 入力データ（RSS記事）

- タイトル: ${request.rss_title}
- URL: ${request.rss_link}
- 本文: ${request.rss_content.substring(0, 3000)}${request.rss_content.length > 3000 ? '...' : ''}
${extractedDataSection}
---

上記のRSS記事情報から、必要な情報（作品名、店舗名、開催日、略称、複数店舗情報など）を抽出し、
仕様に従って最適な記事タイトルを生成してください。

【出力形式】
以下のJSON形式で出力してください:
\`\`\`json
{
  "title": "生成したタイトル（28〜40文字）",
  "_reasoning": "タイトル生成の判断理由（適用したルール、日付の選択理由など）"
}
\`\`\``;
  }

  /**
   * 終わったイベントの指示 (`prompts.ended_event_note` に期間を入れた文)。終わったイベントでなければ null
   *
   * @throws 終わったイベントなのに `prompts.ended_event_note` が無いとき (`pnpm sync:templates` が要る)
   */
  private buildEndedEventNote(template: MergedModularTemplate, request: TitleGenerationRequest): string | null {
    if (!request.endedPeriod) return null;
    const note = template.prompts?.ended_event_note;
    if (typeof note !== 'string' || note.trim() === '') {
      throw new Error('3-title.yaml の prompts.ended_event_note がありません (pnpm sync:templates が要る)');
    }
    return fillTemplate(note, { period: request.endedPeriod });
  }

  /**
   * 抽出済みデータセクションを構築
   * detail-extraction step で抽出済みの情報がある場合、AIに優先的に使用させる
   *
   * @since v2.3.0 extractedEventNumber 追加
   * @since v2.4.0 extractedWorkNameShort 追加 (S1-d Phase 3 で撤去。作品名の短縮判定は
   *   呼び出し側が作品名の取得時点で行い、ここには確定値だけが渡る)
   * @since S1-d Phase 3 extractedCityLabel 追加
   */
  private buildExtractedDataSection(request: TitleGenerationRequest, endedEventNote: string | null): string {
    const parts: string[] = [];

    // 抽出済みデータがあるかチェック
    const hasExtractedData =
      endedEventNote ||
      request.extractedPeriod ||
      request.extractedStoreName ||
      request.extractedWorkName ||
      request.extractedCityLabel ||
      request.extractedTitleLocation ||
      request.extractedEventNumber;

    if (hasExtractedData) {
      parts.push('\n## 抽出済みデータ（以下の情報は検証済みのため、優先的に使用してください）');

      // 作品名（確定）
      //
      // ★ S1-d Phase 3 (2026-08-09): ここに入る値は**呼び出し側で短縮判定済み**。
      //   従来は正式名称と略称を両方渡し「40 字を超える場合のみ略称を使う」という
      //   条件付き指示にしていたが、LLM が守らず 45 / 57 字のタイトルが出ていた。
      //   条件判定を呼び出し側 (作品名の取得時点) へ移し、ここでは確定値だけを渡す。
      if (request.extractedWorkName) {
        parts.push(`- 作品名（確定）: ${request.extractedWorkName}`);
        parts.push(
          `  ※ **この表記をそのまま使う**。本文中の正式名称や副題を足して長くしないこと` +
            `（ユーザーが検索するのは主たる作品名であり、副題・企画名ではない）`
        );
      }


      // 場所の確定値を渡す時は、店舗名と開催都市を載せない (どちらを使うかを LLM に選ばせない。one-more-time #418)
      const location = request.extractedTitleLocation;
      if (location) {
        parts.push(`- タイトルの場所（確定）: ${location.primary}`);
        if (location.fallback) parts.push(`- タイトルの場所（40文字に収まらない時）: ${location.fallback}`);
      }

      if (request.extractedStoreName && !location) {
        parts.push(`- 店舗名（確定）: ${request.extractedStoreName}`);
        parts.push(
          `  ※ **この表記をそのまま使う**。本文から他の会場名を拾って足したり、` +
            `複数会場を「、」で連結したりしないこと（記事本文の見出しと食い違う原因になる）`
        );
      }

      // ★ S1-d Phase 3: 開催都市を構造化データで渡す。
      //   従来は本文 3000 字から LLM が読み取っており、開催地が落ちていた
      //   (実測: 東京・大阪の 2 会場開催なのに `in 渋谷`)。
      if (request.extractedCityLabel && !location) {
        parts.push(`- 開催都市（確定）: ${request.extractedCityLabel}`);
        parts.push(
          `  ※ 「カフェ in {都市}」形式で地名を出す場合は**この値をそのまま使う**。` +
            `本文から都市を推測して書き換えないこと（開催地の欠落・誤りの原因になる）`
        );
      }

      if (request.extractedPeriod) {
        const period = request.extractedPeriod;
        const startDate = `${period.開始.年}${period.開始.日付}`;
        parts.push(`- 開催開始日（確定）: ${startDate}`);

        if (!period.終了.未定 && period.終了.日付) {
          const endDate = `${period.終了.年 || ''}${period.終了.日付}`;
          parts.push(`- 開催終了日（確定）: ${endDate}`);
        } else {
          parts.push(`- 開催終了日: 未定`);
        }

        // タイトルには開始日（月日形式）を使用するよう明示
        // 例: "12月18日" → タイトルに「12月18日よりコラボ開催」と記載
        const startDateForTitle = period.開始.日付; // "12月18日" 形式
        // 終わったイベントは開始日ではなく期間を書くので、この指示を入れない (下の endedEventNote が代わりに指示する)
        if (startDateForTitle && !endedEventNote) {
          parts.push(`- ⚠️ 重要: タイトルの開始日は「${startDateForTitle}」を使用してください。月のみ（例: 12月）ではなく、日付まで含めてください。`);
        }
      }

      // 記事を作った時点で終わっていたイベント (2026-11-27 BOSS 決定)。文言は 3-title.yaml の prompts.ended_event_note
      if (endedEventNote) parts.push(endedEventNote.trimEnd());

      // 開催回数 - v2.3.0 追加
      if (request.extractedEventNumber) {
        parts.push(`- 開催回数: ${request.extractedEventNumber}`);
        parts.push(`  ※ タイトル末尾に配置。形式: 「〜より第N弾コラボ開催」or「〜より第N弾開催」`);
      }

      parts.push('');
    }

    return parts.join('\n');
  }

  /**
   * モジュール化YAMLテンプレートからルール定義セクションを構築
   * @param template モジュール化YAMLテンプレート
   * @param hasConfirmedCityLabel 開催都市の確定値を渡すか
   * @returns ルール定義のテキスト
   */
  private buildRulesSection(template: MergedModularTemplate, hasConfirmedCityLabel: boolean, hasTitleLocation: boolean): string {
    const sections: string[] = [];

    // タイトルの場所の確定値の使い方 (one-more-time #418)。確定値を渡す時だけ送る
    const locationRule = (template.logic as Record<string, unknown> | undefined)?.title_location_rule;
    if (hasTitleLocation && typeof locationRule === 'string') {
      sections.push(`## タイトルの場所（最優先）
${locationRule}`);
    }

    // 文字数制約（モジュール化テンプレート: constraints.title.length）
    const titleConstraints = (template.constraints as any)?.title;
    if (titleConstraints?.length) {
      const tl = titleConstraints.length;
      sections.push(`## 文字数制約（必須）
- 最小: ${tl.min}文字
- 最大: ${tl.max}文字
- 推奨: ${tl.recommended}
- カウント方法: ${titleConstraints.count_rule || '全角・半角・記号・スペースをすべて1文字としてカウント'}`);
    }

    // スペースルール（モジュール化テンプレート: constraints.title.spacing）
    if (titleConstraints?.spacing) {
      sections.push(`## スペースルール
- ${titleConstraints.spacing.rule}`);
    }

    // 作品名の略称ロジック
    if (template.logic?.work_name_normalization) {
      sections.push(`## 作品名の決定ロジック（略称の使用判断）
${template.logic.work_name_normalization}`);
    }

    // 複数店舗のロケーション抽出ロジック
    // ★ 開催都市の確定値を渡すときは送らない。この節は「本文から都市を抜き出し、
    //   AICHI → 名古屋 のように言い換えて / で並べる」と教えるため、確定値 (`4都市` など)
    //   より優先されて入力に無い都市を作っていた (2026-10-10 heroaca-cafe の「宮城」)。
    if (template.logic?.multi_location_extraction && !hasConfirmedCityLabel) {
      sections.push(`## 複数店舗時のロケーション抽出ルール
${template.logic.multi_location_extraction}`);
    }

    // 施設名の分類ロジック
    if (template.logic?.facility_name_classification) {
      sections.push(`## 施設名カテゴリの判定基準
${template.logic.facility_name_classification}`);
    }

    // ルール適用順序
    if (template.logic?.rule_application_order) {
      sections.push(`## ルール適用順序
${template.logic.rule_application_order}`);
    }

    // タイトル命名ルール
    if (template.rules && Array.isArray(template.rules)) {
      const rulesText = template.rules.map((rule: any) => {
        let ruleStr = `### ${rule.id}: ${rule.name}
- 条件: ${rule.condition}`;

        if (rule.template) {
          ruleStr += `\n- テンプレート: ${rule.template}`;
        }
        if (rule.template_primary) {
          ruleStr += `\n- プライマリテンプレート: ${rule.template_primary}`;
        }
        if (rule.template_fallback) {
          ruleStr += `\n- フォールバックテンプレート: ${rule.template_fallback}`;
        }

        // ルール固有のロジック（location_extraction など）
        if (rule.logic) {
          for (const [logicKey, logicValue] of Object.entries(rule.logic)) {
            ruleStr += `\n- ${logicKey}: ${logicValue}`;
          }
        }

        if (rule.example?.template_filled) {
          ruleStr += `\n- 例: ${rule.example.template_filled}`;
        }
        if (rule.template_primary_example?.template_filled) {
          ruleStr += `\n- プライマリ例: ${rule.template_primary_example.template_filled}`;
        }

        return ruleStr;
      }).join('\n\n');

      sections.push(`## タイトル命名ルール（条件分岐）
${rulesText}`);
    }

    return sections.join('\n\n');
  }

  /**
   * AI APIのレスポンスをパース（JSON形式）
   *
   * 応答は `{ title, _reasoning }` の形でなければ読めないものとして扱う ({@link TitleParseError})。
   * ★ 以前は読めない時に「応答の最初の行」をタイトルにしていた。Gemini が `[ { "title": ... } ]` と
   *   配列で包んで返した時に、最初の行の「[」がそのままタイトルになった (2026-11-18)
   * @param response レスポンステキスト
   * @returns タイトルとreasoning
   */
  private parseResponse(response: string): { title: string; _reasoning?: string } {
    let parsed: { title: string; _reasoning?: string };
    try {
      parsed = TITLE_RESPONSE_PARSER.parse(parseJson(response.trim()));
    } catch (error) {
      throw new TitleParseError(error);
    }
    const title = parsed.title.trim();
    if (title === '') throw new TitleParseError(new Error('タイトルが空'));
    return { title, _reasoning: parsed._reasoning || undefined };
  }

  /**
   * タイトルの文字数をカウント
   * 全角・半角・記号・スペースをすべて1文字としてカウント
   * @param title タイトル文字列
   * @returns 文字数
   */
  private countCharacters(title: string): number {
    return title.length;
  }
}

/**
 * シングルトンインスタンス（遅延初期化）
 *
 * @description
 * モジュールロード時ではなく、初回アクセス時にインスタンスを生成します。
 * これにより、環境変数（.env.local）が読み込まれた後にAIプロバイダーが
 * 初期化されることを保証します。
 */
let _titleGenerationService: TitleGenerationService | null = null;

export function getTitleGenerationService(): TitleGenerationService {
  if (!_titleGenerationService) {
    _titleGenerationService = new TitleGenerationService();
  }
  return _titleGenerationService;
}

/**
 * @deprecated Use getTitleGenerationService() instead
 * シングルトンインスタンスへの直接アクセスは非推奨です。
 * 遅延初期化のため、getTitleGenerationService() を使用してください。
 */
export const titleGenerationService = {
  get instance() {
    return getTitleGenerationService();
  },
  generateTitle: (request: TitleGenerationRequest) =>
    getTitleGenerationService().generateTitle(request),
};
