/**
 * Title Generation Types
 * タイトル生成用の型定義
 */

/**
 * 開催期間（ExtractionService からインポートせず独自定義）
 * タイトル生成で使用する開催期間情報
 */
export interface TitleEventPeriod {
  /** 開始日情報 */
  開始: {
    /** 年（YYYY年形式） */
    年: string;
    /** 日付（N月NN日形式） */
    日付: string;
  };
  /** 終了日情報 */
  終了: {
    /** 年（YYYY年形式、未定の場合はnull） */
    年: string | null;
    /** 日付（N月NN日形式、未定の場合はnull） */
    日付: string | null;
    /** 終了日が未定の場合はtrue */
    未定: boolean;
  };
}

/**
 * タイトル生成リクエスト
 *
 * RSS記事情報と抽出済み開催期間を入力として、Claude AIが以下を自動抽出:
 * - 作品名
 * - 略称（存在する場合）
 * - 店舗名
 * - 開催期間.開始日
 * - 複数店舗情報（存在する場合）
 */
export interface TitleGenerationRequest {
  /** RSSアイテムのタイトル */
  rss_title: string;

  /** RSS本文（抜粋 or 全文） */
  rss_content: string;

  /** RSS記事のURL */
  rss_link: string;

  /**
   * detail-extraction step で抽出済みの開催期間（オプション）
   * 指定された場合、AIはこの日付を優先して使用する
   */
  extractedPeriod?: TitleEventPeriod;

  /**
   * detail-extraction step で抽出済みの店舗名（オプション）
   */
  extractedStoreName?: string;

  /**
   * 開催都市の表記（オプション、`東京/大阪` / `4都市`）
   *
   * @description
   * ★ S1-d Phase 3 で追加。**タイトルと H2 を同じ情報源から作るため。**
   *
   * 従来タイトルは都市の構造化データを一切受け取っておらず、LLM が
   * `rss_content`（本文 3000 字）から読み取っていた。そのため実測 4 件で
   * 開催地が欠落していた（東京・大阪の 2 会場開催なのに `in 渋谷` 等）。
   *
   * `deriveStoreContext()` の `都市表記タイトル用` を渡す。区切りは `/`、
   * 4 都市以上は「N都市」に丸め済み（タイトルの文字数制約に合わせた閾値）。
   *
   * @since S1-d Phase 3 (2026-08-09)
   */
  extractedCityLabel?: string;

  /**
   * タイトルの場所の部分（オプション。`deriveTitleLocation` の結果）
   *
   * @description
   * 会場が 1 つなら `カフェ in {会場名}`、会場が複数でブランドが 1 つなら `× {ブランド}`、それ以外は都市の形
   * (one-more-time #418、2026-12-04 BOSS 決定)。渡した時は、店舗名と開催都市の代わりにこの値をプロンプトに載せ、
   * 生成したタイトルが primary か fallback をそのまま含むかを確かめる (含まなければ作り直す)。
   */
  extractedTitleLocation?: { primary: string; fallback: string | null; accepted: string[] };

  /**
   * detail-extraction step で抽出済みの作品名（オプション）
   */
  extractedWorkName?: string;

  /**
   * 開催回数（第N弾形式）
   * @since v2.3.0
   * @description 2-extraction.yaml で抽出された開催回数。
   *              タイトル末尾に配置: 「〜より第N弾コラボ開催」or「〜より第N弾開催」
   * @example "第2弾", "第3弾"
   */
  extractedEventNumber?: string;
  /**
   * 記事を作った時点で終わっていたイベントの、年付きの期間 (例: 2023年8月4日〜8月30日)。あれば、開始日と「より開催」の代わりに
   * この期間をタイトルに入れるよう、3-title.yaml の prompts.ended_event_note をプロンプトに足す (2026-11-27 BOSS 決定)
   */
  endedPeriod?: string;
}

/**
 * Token usage statistics from AI provider
 */
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/**
 * タイトル生成結果
 */
export interface TitleGenerationResult {
  /** 生成されたタイトル（28〜40文字） */
  title: string;

  /** タイトルの文字数 */
  length: number;

  /** 文字数制約を満たしているか */
  is_valid: boolean;

  /**
   * タイトル生成の判断理由（デバッグ用）
   * なぜこのタイトルにしたか、どのルールを適用したかを説明
   */
  _reasoning?: string;

  /** Model used for generation */
  model?: string;

  /** Token usage statistics for cost tracking */
  usage?: TokenUsage;
}
