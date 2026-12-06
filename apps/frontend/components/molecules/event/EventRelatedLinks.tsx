import { useId } from 'react';

/**
 * 企画ページの「関連リンク」(Figma 5 の 2026-12 改訂)。公式サイトはここに置き、h1 の下には出さない。
 * 独自ドメインの公式サイトは、開催が終わると失効したり別のサイトになったりすることが多いため、
 * 注意書きを添える (2026-12-07 BOSS 確定)。
 *
 * SP は「見出し → リンクの箱 → 注意書き」、PC の右の列では全体を 1 枚のカードにする。
 * 企画ページは SP 用と PC 用の 2 か所に置く (片方は display: none) ので、見出しの id は `useId` で分ける。
 * URL の検証 (`isSafeHttpUrl`) は呼び出し側で済ませる。
 */
export function EventRelatedLinks({ officialUrl, className = '' }: { officialUrl: string; className?: string }) {
  const headingId = useId();
  // `isSafeHttpUrl` を通った値は URL としてパースできる (前後の空白は許すので trim する)
  const { hostname } = new URL(officialUrl.trim());
  return (
    <section
      aria-labelledby={headingId}
      className={`flex flex-col gap-3 md:rounded-2xl md:border md:border-(--line-soft) md:bg-bg-elevated md:p-5 ${className}`}
    >
      <h2 id={headingId} className="font-display text-xl font-bold text-ink-strong md:text-base">
        関連リンク
      </h2>
      <a
        href={officialUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex flex-col gap-1 rounded-xl border border-(--line-soft) bg-bg-elevated p-4 hover:border-(--line-strong) md:rounded-none md:border-0 md:bg-transparent md:p-0"
      >
        <span className="font-display font-bold text-primary-700 underline-offset-2 hover:underline">
          公式サイト <span aria-hidden="true">↗</span>
          <span className="sr-only">(新しいタブで開きます)</span>
        </span>
        <span className="break-all text-xs text-ink-muted">{hostname}</span>
      </a>
      <p className="text-xs text-ink-muted">
        外部のサイトです。開催が終わると、内容が変わったり見られなくなったりすることがあります
      </p>
    </section>
  );
}
