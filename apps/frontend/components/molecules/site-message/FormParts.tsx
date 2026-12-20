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
  useTransition,
  type FormEvent,
  type ReactNode,
} from 'react';

import { SITE_MESSAGE_BODY_MAX_CHARS } from '@revolution/schemas/site-message-constants';

import type { SiteMessageResult } from '@/actions/site-message';
import { HONEYPOT_FIELD, TURNSTILE_FIELD } from '@/lib/site-messages/fields';

/**
 * お問い合わせとご要望・不具合の報告のフォームで共有する部品 (Figma v5 B-1〜B-6、PC `360:3389` ほか)。
 * 欄の見た目 (枠・誤りの色・フォーカス) はプロフィール編集 (`app/mypage/profile/ProfileForm.tsx`) にそろえ、
 * 高さと角は Figma のフォームに合わせて大きくしている。
 */

/** Server Action が結果を返さなかった時 (通信が切れたなど) の文 */
const SUBMIT_FAILED = '送信できませんでした。通信を確かめて、もう一度お試しください。';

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
function HoneypotField() {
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
function ConsentNote() {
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
function FormAlert({ message }: { message?: string }) {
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

function SubmitButton({ pending }: { pending: boolean }) {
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

type TurnstileHandle = { reset: () => void };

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
const TurnstileWidget = forwardRef<TurnstileHandle>(function TurnstileWidget(_, ref) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(
    () => typeof window !== 'undefined' && Boolean(window.turnstile)
  );
  const [failed, setFailed] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      reset: () => {
        if (widgetId.current) window.turnstile?.reset(widgetId.current);
      },
    }),
    []
  );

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

/** 欄の誤りの文を、読み上げで欄と結ぶ (`aria-describedby`) */
export type DescribedBy = (id: string, help?: string) => string | undefined;

/**
 * お問い合わせとご要望で共有するフォームの枠。送信・誤りの表示・Turnstile の作り直しと、末尾の共通の欄
 * (隠し欄・Turnstile・同意・まとめ・ボタン) を持つ。欄は children で渡す。
 *
 * - 入力欄は state で持たない (onSubmit で送るので、送信が断られても書いた内容は残る。`<form action>` と違い
 *   React はフォームを空にしない)
 * - 通信が切れた・サーバーが落ちた時、Server Action は結果を返さずに reject する。投げたままにするとエラーの画面に
 *   差し替わって書いた内容が消えるので、ここで受けて送信の失敗として出す
 * - Turnstile のトークンは 1 回しか使えない。入力の誤りで返った時はサーバーがまだ使っていない (検査が先) ので、
 *   作り直さない
 */
export function SiteMessageForm({
  action,
  onSent,
  children,
}: {
  action: (formData: FormData) => Promise<SiteMessageResult>;
  onSent: (formData: FormData) => void;
  children: (field: { errors: Record<string, string>; describedBy: DescribedBy }) => ReactNode;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string>();
  const [pending, startTransition] = useTransition();
  const turnstile = useRef<TurnstileHandle>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await action(formData).catch(() => null);
      if (result?.ok) {
        onSent(formData);
        return;
      }
      setErrors(result?.fieldErrors ?? {});
      setAlert(result ? result.error : SUBMIT_FAILED);
      if (!result?.fieldErrors) turnstile.current?.reset();
    });
  }

  const describedBy: DescribedBy = (id, help) =>
    [errors[id] ? `${id}-error` : null, help].filter(Boolean).join(' ') || undefined;

  return (
    <form
      onSubmit={onSubmit}
      // JS が動く前に送られても、入力を URL に載せない (GET の送信にしない)
      method="post"
      noValidate
      className="relative flex flex-col gap-6 rounded-2xl border border-(--line-soft) bg-bg-elevated p-5 md:p-6"
    >
      {children({ errors, describedBy })}
      <HoneypotField />
      <TurnstileWidget ref={turnstile} />
      <ConsentNote />
      <FormAlert message={alert} />
      <SubmitButton pending={pending} />
    </form>
  );
}

/** 1 行の入力欄 (メールアドレス・URL) */
export function TextField({
  name,
  type,
  label,
  required,
  defaultValue,
  help,
  onChange,
  errors,
  describedBy,
}: {
  name: string;
  type: 'email' | 'url';
  label: string;
  required: boolean;
  defaultValue?: string;
  help?: ReactNode;
  /** 欄が消えても値を残したい時だけ渡す (ほかは入力欄が値を持つ) */
  onChange?: (value: string) => void;
  errors: Record<string, string>;
  describedBy: DescribedBy;
}) {
  return (
    <div>
      <FieldLabel htmlFor={name} required={required}>
        {label}
      </FieldLabel>
      <input
        id={name}
        name={name}
        type={type}
        {...(type === 'email' ? { autoComplete: 'email' } : { inputMode: 'url' as const })}
        defaultValue={defaultValue}
        onChange={onChange && (event => onChange(event.target.value))}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={describedBy(name, help ? `${name}-help` : undefined)}
        placeholder={type === 'email' ? 'you@example.com' : 'https://...'}
        className={inputClass(Boolean(errors[name]))}
      />
      <FieldError id={`${name}-error`} message={errors[name]} />
      {help && <FieldHelp id={`${name}-help`}>{help}</FieldHelp>}
    </div>
  );
}

/** 内容の欄 (必須・2,000 字まで) */
export function BodyField({
  rows,
  errors,
  describedBy,
}: {
  rows: number;
  errors: Record<string, string>;
  describedBy: DescribedBy;
}) {
  return (
    <div>
      <FieldLabel htmlFor="body" required>
        内容
      </FieldLabel>
      <textarea
        id="body"
        name="body"
        rows={rows}
        maxLength={SITE_MESSAGE_BODY_MAX_CHARS}
        aria-invalid={errors.body ? true : undefined}
        aria-describedby={describedBy('body')}
        placeholder="できるだけ詳しくお書きください (2,000 字まで)"
        className={`${inputClass(Boolean(errors.body))} resize-y leading-[1.8]`}
      />
      <FieldError id="body-error" message={errors.body} />
    </div>
  );
}
