'use client';

import Link from 'next/link';
import Script from 'next/script';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { HONEYPOT_FIELD, TURNSTILE_FIELD } from '@/lib/site-messages/fields';

/**
 * お問い合わせとご要望・不具合の報告のフォームで共有する部品 (Figma v5 B-1〜B-6、PC `360:3389` ほか)。
 * 欄の見た目はプロフィール編集 (`app/mypage/profile/ProfileForm.tsx`) にそろえる。
 */

/** Server Action が結果を返さなかった時 (通信が切れたなど) の文 */
export const SUBMIT_FAILED = '送信できませんでした。通信を確かめて、もう一度お試しください。';

export const inputClass = (invalid: boolean) =>
  `min-h-12 w-full rounded-xl border bg-bg-elevated px-4 py-3 text-base text-ink-strong placeholder:text-ink-disabled outline-hidden focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500 ${
    invalid ? 'border-status-cancelled' : 'border-(--line-strong)'
  }`;

/** 欄の名前と、必須 / 任意の印 */
export function FieldLabel({
  htmlFor,
  required,
  children,
  as = 'label',
}: {
  htmlFor?: string;
  required: boolean;
  children: ReactNode;
  as?: 'label' | 'legend';
}) {
  const Tag = as;
  return (
    <Tag
      htmlFor={as === 'label' ? htmlFor : undefined}
      className="mb-2 flex items-center gap-2 font-display text-sm font-bold text-ink-strong"
    >
      {children}
      <span
        className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-bold ${
          required
            ? 'bg-bg-tinted text-primary-700'
            : 'bg-status-scheduled-surface text-status-scheduled-ink'
        }`}
      >
        {required ? '必須' : '任意'}
      </span>
    </Tag>
  );
}

/** 欄の下の誤りの文 */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-2 text-xs font-bold text-status-cancelled">
      {message}
    </p>
  );
}

/** 欄の下の説明 */
export function FieldHelp({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-2 text-xs leading-[1.7] text-ink-muted">
      {children}
    </p>
  );
}

/** 種別を 1 つ選ぶカード (ラジオボタン) */
export function ChoiceCards<T extends string>({
  name,
  options,
  value,
  onChange,
  error,
}: {
  name: string;
  options: Record<T, string>;
  value: T | '';
  onChange: (value: T) => void;
  error?: string;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined}>
      <FieldLabel as="legend" required>
        種別
      </FieldLabel>
      <div className="flex flex-col gap-2">
        {(Object.entries(options) as [T, string][]).map(([key, label]) => {
          const checked = value === key;
          return (
            <label
              key={key}
              className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-[0.9375rem] leading-[1.6] text-ink-strong transition-colors has-focus-visible:ring-2 has-focus-visible:ring-primary-500 ${
                checked
                  ? 'border-primary-500 bg-bg-tinted font-bold'
                  : error
                    ? 'border-status-cancelled bg-bg-elevated'
                    : 'border-(--line-strong) bg-bg-elevated hover:bg-bg-tinted'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={key}
                checked={checked}
                onChange={() => onChange(key)}
                className="size-4 shrink-0 accent-primary-600"
              />
              {label}
            </label>
          );
        })}
      </div>
      <FieldError id={errorId} message={error} />
    </fieldset>
  );
}

/** 人には見えない欄。画面読み上げとキーボードからも外す。値が入っていれば、サーバーは機械の送信とみなす */
export function HoneypotField() {
  return (
    <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
      <label>
        この欄は空のままにしてください
        <input type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  );
}

/** 同意の文 */
export function ConsentNote() {
  return (
    <p className="text-xs text-ink-muted">
      <Link href="/privacy" className="text-primary-700 underline-offset-2 hover:underline">
        プライバシーポリシー
      </Link>{' '}
      に同意して送信します
    </p>
  );
}

/** 送信ボタンの上のまとめ (入力の誤り・送信の失敗) */
export function FormAlert({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-xl bg-status-cancelled-surface px-4 py-3 text-sm text-status-cancelled"
    >
      {message}
    </p>
  );
}

export function SubmitButton({ pending }: { pending: boolean }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-12 w-full rounded-xl bg-primary-strong px-6 py-3 font-display font-bold tracking-wide text-white transition-colors hover:bg-primary-strong-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 disabled:opacity-60"
    >
      {pending ? '送信しています…' : '送信する'}
    </button>
  );
}

/** 送った後の表示 (同じ URL のまま、フォームと置き換える) */
export function SentPanel({
  title,
  children,
  note,
  link,
}: {
  title: string;
  children: ReactNode;
  note?: ReactNode;
  link: { href: string; label: string };
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 置き換えた後、画面読み上げとキーボードの位置を完了の見出しへ移す
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-(--line-soft) bg-bg-elevated p-6">
      <span
        aria-hidden="true"
        className="flex size-10 items-center justify-center rounded-full bg-success-surface text-xl text-success-ink"
      >
        ✓
      </span>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-xl font-bold text-ink-strong outline-hidden"
      >
        {title}
      </h2>
      <p className="text-[0.9375rem] leading-[1.8] text-ink-body">{children}</p>
      {note && (
        <p className="rounded-xl bg-bg-tinted px-4 py-3 text-sm leading-[1.7] text-primary-700">
          {note}
        </p>
      )}
      <Link
        href={link.href}
        className="flex min-h-12 items-center justify-center rounded-xl border border-(--line-strong) font-display font-bold text-ink-strong hover:bg-bg-tinted"
      >
        {link.label}
      </Link>
    </section>
  );
}

export type TurnstileHandle = { reset: () => void };

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Cloudflare Turnstile のウィジェット。トークンはウィジェットがフォームの隠し欄 (`cf-turnstile-response`) に入れる。
 * トークンは 1 回しか使えないので、送信が断られたら reset() で作り直す。
 * サイトキーが無い環境では何も出さない (サーバーが送信を断る)
 */
export const TurnstileWidget = forwardRef<TurnstileHandle>(function TurnstileWidget(_, ref) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(
    () => typeof window !== 'undefined' && Boolean(window.turnstile)
  );
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (widgetId.current) window.turnstile?.reset(widgetId.current);
    },
  }));

  const render = useCallback(() => {
    if (!siteKey || !containerRef.current || !window.turnstile || widgetId.current) return;
    widgetId.current = window.turnstile.render(containerRef.current, {
      sitekey: siteKey,
      'response-field-name': TURNSTILE_FIELD,
      language: 'ja',
      // 読めない・解けない時は案内を出す (出さないと、送っても断られる理由が分からない)。解き直せたら消す
      'error-callback': () => setFailed(true),
      callback: () => setFailed(false),
    });
  }, [siteKey]);

  useEffect(() => {
    if (loaded) render();
    return () => {
      if (widgetId.current) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [loaded, render]);

  if (!siteKey) return null;
  return (
    <>
      <Script
        src={TURNSTILE_SCRIPT}
        strategy="afterInteractive"
        onReady={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
      <div ref={containerRef} className="min-h-[65px]" />
      {failed && (
        <p role="alert" className="text-xs text-status-cancelled">
          ロボットでないことの確認の部品を読み込めませんでした。ページを開き直すか、広告ブロックなどの機能を止めてお試しください。
        </p>
      )}
    </>
  );
});
