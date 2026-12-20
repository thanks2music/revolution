import { withSentryConfig } from '@sentry/nextjs';
import { IMAGE_DEVICE_SIZES, IMAGE_QUALITIES, IMAGE_SIZES, R2_IMAGE_HOST } from './lib/image-config.mjs';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  // Next.js 公式推奨: shared/schemas/ workspace の .ts ファイルを直接 transpile する
  transpilePackages: ['@revolution/reviews', '@revolution/schemas', '@revolution/slack'],

  // HEIC を読む libheif (WebAssembly を JS に埋め込んだ物) をバンドルせず、node_modules から読む
  // (one-more-time #163)。sharp は Next の既定でバンドルの外にある
  serverExternalPackages: ['heic-decode', 'libheif-js'],

  /**
   * Vercel Functions に sharp を入れない (Vercel の Functions Storage の削減)
   * - next/og (ImageResponse) は sharp を任意で読み込み、無ければ同梱の resvg で PNG を作る。
   *   frontend は sharp を直接使っておらず、画像の最適化は Vercel 側で行われる
   * - next 本体は Vercel 上で sharp をサーバー本体のトレースからしか外さず、OG 画像と記事ページの
   *   関数には sharp と libvips (約 17MB) が入っていた
   * - 値は apps/frontend からの glob で、`**` は親 (../../node_modules) まで届かない。
   *   pnpm の実体 (.pnpm/<名前>@<版>) と、そこを指す symlink の両方を外す (symlink だけ残ると、行き先の無い
   *   symlink が関数に入る)。pnpm の配置を変えたら、ここが効いているか .nft.json で確かめる
   * - Vercel 以外 (standalone など) で配るなら見直す。そこでは画像の最適化に sharp が要る
   * - キーは sharp を引き込むルート (next/og の OG 画像がある記事) だけにする。口コミの写真の変換は
   *   sharp を使うので、全ルート (`/*`) にすると写真を変換するルートからも消える (one-more-time #163)。
   *   否定のキー (`!…`) は使わない。Next は除外のキーを `next-server` にも照らし (picomatch、
   *   next/dist/build/collect-build-traces.js)、否定は当たってしまうため、全ルートの除外に広がる。
   *   2026-11-22 の本番ビルドで、30 ルートのどれにも sharp が入らないことを .nft.json で確かめた
   *   (写真の変換をまだどのルートからも呼んでいない時点)。next/og を使うルートを足したら、ここに足す
   * https://nextjs.org/docs/app/api-reference/config/next-config-js/output#caveats
   */
  outputFileTracingExcludes: {
    '/articles/**': [
      '../../node_modules/.pnpm/sharp@*/**',
      '../../node_modules/.pnpm/@img+sharp-*/**',
      '../../node_modules/.pnpm/node_modules/sharp',
      '../../node_modules/.pnpm/node_modules/@img/sharp-*',
      '../../node_modules/.pnpm/*/node_modules/sharp',
      '../../node_modules/.pnpm/*/node_modules/@img/sharp-*',
    ],
  },
  // 審査のプロンプト (scripts/fetch-templates.sh がビルドの最初に templates repo から取り込む) を
  // サーバーの関数に含める。実行時に fs で読むので、静的な解析では含まれない。
  // 審査を走らせるのは口コミの投稿のページ (の Server Action) だけ。審査器を呼ぶルートを足したら、ここにも足す
  outputFileTracingIncludes: {
    '/[event_type]/[id]/[occurrence_slug]/review': ['./templates/reviews/**'],
    // プロフィール画像の審査 (one-more-time #171)。画像を設定する画面の Server Action が after() で審査する
    '/mypage/profile': ['./templates/reviews/**'],
    '/onboarding': ['./templates/reviews/**'],
  },

  /**
   * 画像最適化設定
   * - AVIF/WebP形式をサポート
   * - リモート画像ホストの許可リスト
   * - デバイスサイズとキャッシュ設定
   */
  images: {
    formats: ['image/avif', 'image/webp'],
    // 記事の画像処理 (lib/mdx/article-image.ts) と共有する値は lib/image-config.mjs に置く
    deviceSizes: IMAGE_DEVICE_SIZES,
    imageSizes: IMAGE_SIZES,
    minimumCacheTTL: 60, // 60秒（ISRと整合）
    qualities: IMAGE_QUALITIES, // Next.js 16 デフォルト設定
    remotePatterns: [
      // Cloudflare R2画像用の設定（記事の画像・ogImage等）
      {
        protocol: 'https',
        hostname: R2_IMAGE_HOST,
      },
    ],
  },

  /**
   * セキュリティヘッダーの設定
   * - CSP (Content Security Policy)
   * - HSTS (HTTP Strict Transport Security)
   * - X-Frame-Options, X-Content-Type-Options等
   */
  async headers() {
    // CSP connect-src 用に Supabase オリジンを env から動的抽出。
    // Crescendolls 会員機能（Auth / PostgREST / Realtime）のブラウザ実リクエストが
    // CSP でブロックされないために必須。
    //
    // - ハードコードした本番 ref のフォールバックは持たない（env が真実源）。
    // - CI build は SKIP_ENV_VALIDATION=true かつ Supabase env 未設定で走るため、
    //   env 未設定時は Supabase 由来の CSP エントリを安全に省略する
    //   （new URL(undefined) でクラッシュさせない = Build Apps を落とさない）。
    // - URL の不正値（解析失敗）も握りつぶして省略し、ヘッダ生成を止めない。
    let supabaseOrigin = '';
    let supabaseWsOrigin = '';
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      try {
        const supabaseUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
        supabaseOrigin = supabaseUrl.origin;
        // Realtime は WebSocket で接続するため WS オリジンも許可する。
        // protocol を https:→wss: / http:→ws: に切り替える（new URL の
        // protocol setter は origin を安全に再計算する）。local の
        // http://127.0.0.1:54321 でも ws://127.0.0.1:54321 が CSP に入る。
        const wsUrl = new URL(supabaseUrl.href);
        wsUrl.protocol = supabaseUrl.protocol === 'http:' ? 'ws:' : 'wss:';
        supabaseWsOrigin = wsUrl.origin;
      } catch {
        // URL 不正時は Supabase エントリを省略（ヘッダ生成は継続）。
        supabaseOrigin = '';
        supabaseWsOrigin = '';
      }
    }
    // CSP connect-src 用に Sentry の ingest オリジンを DSN から動的抽出。
    // 上の Supabase と同じ方針（env が真実源 / 解析失敗は握りつぶして省略）。
    //
    // - `*.sentry.io` のワイルドカードは使わない。DSN から導出すればリージョン変更にも
    //   追従し、許可範囲を最小に保てる。
    // - URL.origin は userinfo（DSN の public key 部分）を含まないため、
    //   CSP ヘッダに載せても鍵は漏れない。
    // - ⚠️ headers() は **build 時に評価される**。NEXT_PUBLIC_SENTRY_DSN が
    //   ビルド環境に無いとこのエントリが黙って抜け、クライアントのイベントが
    //   全滅するのに何のエラーも出ない。Vercel の Production / Preview 両方に設定すること。
    let sentryIngestOrigin = '';
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      try {
        sentryIngestOrigin = new URL(process.env.NEXT_PUBLIC_SENTRY_DSN).origin;
      } catch {
        sentryIngestOrigin = '';
      }
    }
    // CSP connect-src 用に、口コミの写真の受け取り場所 (R2) のオリジンを env から作る。
    // ブラウザは署名付き URL へ直接 PUT する (shared/reviews/photos/storage.ts)。S3 の SDK は
    // バケットをホスト名に入れる形 (https://<バケット>.<アカウント>.r2.cloudflarestorage.com) で
    // URL を作るので、そのオリジンだけを許す。上と同じく、env が無い・不正な時は省略する
    // (置き場所が無い時は写真の欄も出ない)。headers() は build 時に評価されるので、
    // REVIEW_R2_ENDPOINT と REVIEW_R2_INTAKE_BUCKET は Vercel の build でも読める必要がある。
    let reviewIntakeOrigin = '';
    if (process.env.REVIEW_R2_ENDPOINT && process.env.REVIEW_R2_INTAKE_BUCKET) {
      try {
        const endpoint = new URL(process.env.REVIEW_R2_ENDPOINT);
        endpoint.hostname = `${process.env.REVIEW_R2_INTAKE_BUCKET}.${endpoint.hostname}`;
        reviewIntakeOrigin = endpoint.origin;
      } catch {
        reviewIntakeOrigin = '';
      }
    }
    const connectSrc = [
      "'self'",
      supabaseOrigin,
      supabaseWsOrigin,
      sentryIngestOrigin,
      reviewIntakeOrigin,
    ]
      .filter(Boolean)
      .join(' ');

    return [
      {
        source: '/:path*',
        headers: [
          // Content Security Policy
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              // Next.js の実行に 'unsafe-eval' 'unsafe-inline' が要る。Turnstile (お問い合わせ・ご要望のフォーム) は
              // script と iframe を challenges.cloudflare.com から読む
              // (https://developers.cloudflare.com/turnstile/reference/content-security-policy/)
              "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://challenges.cloudflare.com",
              'frame-src https://challenges.cloudflare.com',
              "style-src 'self' 'unsafe-inline'", // Tailwind CSSに必要
              "img-src 'self' data: https:",
              "font-src 'self' data:",
              `connect-src ${connectSrc}`,
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
          // HTTP Strict Transport Security (本番環境のみ)
          ...(process.env.NODE_ENV === 'production'
            ? [
                {
                  key: 'Strict-Transport-Security',
                  value: 'max-age=31536000; includeSubDomains; preload',
                },
              ]
            : []),
          // X-Frame-Options (クリックジャッキング対策)
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          // X-Content-Type-Options (MIMEタイプスニッフィング対策)
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          // Referrer Policy
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          // Permissions Policy
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: 'we-are-all-one',
  project: 'revolution-frontend',

  // 認証は env 経由のみ。未設定ならアップロードは skip され build は通る
  // (CI の SKIP_ENV_VALIDATION build を落とさないため)。
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // アップロード済みの source map を成果物から削除する (公開ダウンロードの防止)。
  // v10 時点の既定も true だが、将来の既定変更に備えて ai-writer と揃えて明示する。
  sourcemaps: { deleteSourcemapsAfterUpload: true },

  silent: !process.env.CI,

  disableLogger: true,
});
