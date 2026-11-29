import type { ReactNode } from 'react';

type Props = {
  title: string;
  subtitle?: string;
  /** Right-aligned slot — e.g. "View all" link */
  action?: ReactNode;
  /** Title heading level. Default: h2 */
  level?: 'h1' | 'h2' | 'h3';
  /**
   * - `default`: 大きな見出し (一覧のページなど)
   * - `compact`: Figma v5 のホームの節の見出し。小さめの見出しを左に、`action` を右に並べ、説明は 1 行
   */
  variant?: 'default' | 'compact';
  /** 見出しの前に置く印 (例: 開催中の青い点)。compact のみ */
  leading?: ReactNode;
  /** 見出しのすぐ後ろに置くラベル (例: 「読み物」)。compact のみ */
  badge?: ReactNode;
};

/**
 * 節の見出し。2026-11-29 に「No. 00x / …」の行 (eyebrow) と黄色の短い線を全ページで外した
 * (Figma v5 に無いため、BOSS 確定)。
 */
export const SectionHeader = ({
  title,
  subtitle,
  action,
  level = 'h2',
  variant = 'default',
  leading,
  badge,
}: Props) => {
  const Heading = level;

  if (variant === 'compact') {
    return (
      <header className="mb-3 md:mb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {leading}
            <Heading className="font-display text-lg font-black text-ink-strong md:text-xl">
              {title}
            </Heading>
            {badge}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
        {subtitle && <p className="mt-1 text-xs text-ink-muted md:text-sm">{subtitle}</p>}
      </header>
    );
  }

  return (
    <header className="mb-8 flex flex-col gap-1 md:flex-row md:items-end md:justify-between md:gap-6">
      <div className="flex-1">
        <Heading className="font-display text-3xl text-ink-strong md:text-4xl">{title}</Heading>
        {subtitle && (
          <p className="mt-3 max-w-prose text-sm leading-relaxed text-ink-muted md:text-base/6">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 self-start md:self-end">{action}</div>}
    </header>
  );
};

export default SectionHeader;
