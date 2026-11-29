'use client';

import { useRef, type ReactNode } from 'react';
import { gsap } from 'gsap';
import { SplitText } from 'gsap/SplitText';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP, SplitText);

/** 動きの数値 (Figma の「Hero 絵コンテ (A・C)」の案 C と同じ) */
export const HERO_INTRO_MOTION = {
  delay: 0.2,
  charStagger: 0.035,
  charDuration: 0.5,
  charRise: 16,
  afterDuration: 0.4,
} as const;

/**
 * ホームの Hero の入り方。中の `[data-hero-copy]` (キャッチコピーの h1) を 1 文字ずつ下から出し、
 * 続けて `[data-hero-after]` (タグラインと口コミの帯) を順に出す。
 *
 * - 文字は SSR の HTML に最初から入っている。隠すのは CSS (`.hero-intro`、`styles/globals.css`) で、
 *   JS が動き、かつ動きを減らす設定でない時だけ。GSAP が読めなくても 3 秒後に CSS で見せる
 *   (その後に GSAP が動いた時は、出ている文字を隠し直さない)
 * - 動きを減らす設定の人には、何もしない (最初から完成した文字のまま)
 * - SplitText の `aria: 'auto'` (既定) で、読み上げには分ける前の 1 文を渡す
 * - 文字 (chars) だけを分けるので、フォントの読み込み後に分け直す必要は無い (`autoSplit` は行を分ける時だけ効く)
 */
export function HeroIntro({ children }: { children: ReactNode }) {
  const scope = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = scope.current;
      const copy = root?.querySelector<HTMLElement>('[data-hero-copy]');
      if (!root || !copy) return;
      const after = root.querySelectorAll<HTMLElement>('[data-hero-after]');
      const m = HERO_INTRO_MOTION;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // 読み込みが遅く、CSS の安全網 (3 秒) で先に文字が出ていたら、隠して出し直すとちらつくので動かさない
        if (getComputedStyle(root).visibility === 'visible') return;
        gsap.set(root, { autoAlpha: 1 });
        SplitText.create(copy, {
          type: 'chars',
          onSplit: self =>
            gsap
              .timeline({ delay: m.delay })
              .from(self.chars, {
                y: m.charRise,
                autoAlpha: 0,
                duration: m.charDuration,
                ease: 'power3.out',
                stagger: m.charStagger,
              })
              .from(after, { autoAlpha: 0, y: 8, duration: m.afterDuration, stagger: 0.2 }),
        });
      });
      return () => mm.revert();
    },
    { scope }
  );

  return (
    <div ref={scope} className="hero-intro">
      {children}
    </div>
  );
}
