'use client';

import { useRef, useState, useTransition, type FormEvent } from 'react';

import {
  CONTACT_CATEGORIES,
  SITE_MESSAGE_BODY_MAX_CHARS,
  type ContactCategory,
} from '@revolution/schemas/site-message';

import { submitContactMessage } from '@/actions/site-message';
import {
  ChoiceCards,
  ConsentNote,
  FieldError,
  FieldHelp,
  FieldLabel,
  FormAlert,
  HoneypotField,
  SentPanel,
  SUBMIT_FAILED,
  SubmitButton,
  TurnstileWidget,
  inputClass,
  type TurnstileHandle,
} from '@/components/molecules/site-message/FormParts';

/**
 * お問い合わせのフォーム (Figma v5 B-1〜B-3)。ログイン中は登録のメールアドレスを入れておく。
 * 入力の値は state で持つ (送信が断られても、書いた内容を消さないため)
 */
export function ContactForm({ memberEmail }: { memberEmail: string | null }) {
  const [category, setCategory] = useState<ContactCategory | ''>('');
  const [email, setEmail] = useState(memberEmail ?? '');
  const [pageUrl, setPageUrl] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string>();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const turnstile = useRef<TurnstileHandle>(null);

  if (sentTo) {
    return (
      <SentPanel
        title="送信しました"
        note="しばらく経ってもメールが届かない時は、迷惑メールのフォルダもご確認ください。"
        link={{ href: '/', label: 'トップへ戻る' }}
      >
        お問い合わせを受け付けました。内容を確かめて、ご連絡が必要な場合は {sentTo} にお送りします。
      </SentPanel>
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      // 通信が切れた・サーバーが落ちた時、Server Action は結果を返さずに reject する。投げたままにすると
      // エラーの画面に差し替わって書いた内容が消えるので、ここで受けて送信の失敗として出す
      const result = await submitContactMessage(formData).catch(() => null);
      if (!result) {
        setAlert(SUBMIT_FAILED);
        turnstile.current?.reset();
        return;
      }
      if (result.ok) {
        setSentTo(email.trim());
        return;
      }
      setErrors(result.fieldErrors ?? {});
      setAlert(result.error);
      // トークンは 1 回しか使えない。入力の誤りで返った時はサーバーがまだ使っていないので、作り直さない
      if (!result.fieldErrors) turnstile.current?.reset();
    });
  }

  const describedBy = (id: string, help?: string) =>
    [errors[id] ? `${id}-error` : null, help].filter(Boolean).join(' ') || undefined;

  return (
    <form
      onSubmit={onSubmit}
      // JS が動く前に送られても、入力を URL に載せない (GET の送信にしない)
      method="post"
      noValidate
      className="relative flex flex-col gap-6 rounded-2xl border border-(--line-soft) bg-bg-elevated p-5 md:p-6"
    >
      <ChoiceCards
        name="category"
        options={CONTACT_CATEGORIES}
        value={category}
        onChange={setCategory}
        error={errors.category}
      />

      <div>
        <FieldLabel htmlFor="email" required>
          メールアドレス
        </FieldLabel>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={event => setEmail(event.target.value)}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={describedBy('email', 'email-help')}
          placeholder="you@example.com"
          className={inputClass(Boolean(errors.email))}
        />
        <FieldError id="email-error" message={errors.email} />
        <FieldHelp id="email-help">
          {memberEmail ? 'ログイン中のため、登録のアドレスを入れています。' : null}
          回答はこのアドレスにお送りします。
        </FieldHelp>
      </div>

      <div>
        <FieldLabel htmlFor="pageUrl" required={false}>
          該当するページの URL
        </FieldLabel>
        <input
          id="pageUrl"
          name="pageUrl"
          type="url"
          inputMode="url"
          value={pageUrl}
          onChange={event => setPageUrl(event.target.value)}
          aria-invalid={errors.pageUrl ? true : undefined}
          aria-describedby={describedBy('pageUrl')}
          placeholder="https://..."
          className={inputClass(Boolean(errors.pageUrl))}
        />
        <FieldError id="pageUrl-error" message={errors.pageUrl} />
      </div>

      <div>
        <FieldLabel htmlFor="body" required>
          内容
        </FieldLabel>
        <textarea
          id="body"
          name="body"
          rows={6}
          maxLength={SITE_MESSAGE_BODY_MAX_CHARS}
          value={body}
          onChange={event => setBody(event.target.value)}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={describedBy('body')}
          placeholder="できるだけ詳しくお書きください (2,000 字まで)"
          className={`${inputClass(Boolean(errors.body))} min-h-36 resize-y leading-[1.8]`}
        />
        <FieldError id="body-error" message={errors.body} />
      </div>

      <HoneypotField />
      <TurnstileWidget ref={turnstile} />
      <ConsentNote />
      <FormAlert message={alert} />
      <SubmitButton pending={pending} />
    </form>
  );
}
