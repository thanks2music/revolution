'use client';

import { useRef, useState, useTransition, type FormEvent } from 'react';

import {
  FEEDBACK_CATEGORIES,
  SITE_MESSAGE_BODY_MAX_CHARS,
  type FeedbackCategory,
} from '@revolution/schemas/site-message';

import { submitFeedbackMessage } from '@/actions/site-message';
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

/** 種別ごとの URL の欄。無い種別では欄を出さない */
const URL_FIELD: Partial<
  Record<FeedbackCategory, { label: string; required: boolean; help?: string }>
> = {
  event_request: {
    label: '公式サイトの URL',
    required: true,
    help: '載っていないイベントの公式サイトか、公式 SNS の告知の URL',
  },
  bug: { label: '起きたページの URL', required: false },
};

/**
 * ご要望・不具合の報告のフォーム (Figma v5 B-4〜B-6)。種別で欄が変わる。お返事はしない前提で、メールアドレスは任意。
 * 入力の値は state で持つ (送信が断られても、書いた内容を消さないため)
 */
export function FeedbackForm() {
  const [category, setCategory] = useState<FeedbackCategory | ''>('');
  const [url, setUrl] = useState('');
  const [body, setBody] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string>();
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  const turnstile = useRef<TurnstileHandle>(null);

  if (sent) {
    return (
      <SentPanel
        title="ありがとうございました"
        link={{ href: '/updates', label: 'アップデート情報を見る' }}
      >
        いただいた声は、今後の改善の参考にします。開催の追加は、公式の情報を確かめた後に記事にします
        (すべてを載せられるとは限りません)。
      </SentPanel>
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(async () => {
      // 通信が切れた・サーバーが落ちた時、Server Action は結果を返さずに reject する。投げたままにすると
      // エラーの画面に差し替わって書いた内容が消えるので、ここで受けて送信の失敗として出す
      const result = await submitFeedbackMessage(formData).catch(() => null);
      if (!result) {
        setAlert(SUBMIT_FAILED);
        turnstile.current?.reset();
        return;
      }
      if (result.ok) {
        setSent(true);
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
  const urlField = category ? URL_FIELD[category] : undefined;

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
        options={FEEDBACK_CATEGORIES}
        value={category}
        onChange={setCategory}
        error={errors.category}
      />

      {urlField && (
        <div>
          <FieldLabel htmlFor="url" required={urlField.required}>
            {urlField.label}
          </FieldLabel>
          <input
            id="url"
            name="url"
            type="url"
            inputMode="url"
            value={url}
            onChange={event => setUrl(event.target.value)}
            aria-invalid={errors.url ? true : undefined}
            aria-describedby={describedBy('url', urlField.help ? 'url-help' : undefined)}
            placeholder="https://..."
            className={inputClass(Boolean(errors.url))}
          />
          <FieldError id="url-error" message={errors.url} />
          {urlField.help && <FieldHelp id="url-help">{urlField.help}</FieldHelp>}
        </div>
      )}

      <div>
        <FieldLabel htmlFor="body" required>
          内容
        </FieldLabel>
        <textarea
          id="body"
          name="body"
          rows={5}
          maxLength={SITE_MESSAGE_BODY_MAX_CHARS}
          value={body}
          onChange={event => setBody(event.target.value)}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={describedBy('body')}
          placeholder="できるだけ詳しくお書きください (2,000 字まで)"
          className={`${inputClass(Boolean(errors.body))} min-h-32 resize-y leading-[1.8]`}
        />
        <FieldError id="body-error" message={errors.body} />
      </div>

      {category === 'bug' && (
        <p className="rounded-xl bg-bg-tinted px-4 py-3 text-sm leading-[1.7] text-primary-700">
          不具合の調査のため、お使いのブラウザと端末の種類 (例: iPhone / Safari 18)
          を添えて送ります。プライバシーポリシーに沿って扱います。
        </p>
      )}

      <div>
        <FieldLabel htmlFor="email" required={false}>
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
        <FieldHelp id="email-help">詳しく伺いたい時だけご連絡します。</FieldHelp>
      </div>

      <HoneypotField />
      <TurnstileWidget ref={turnstile} />
      <ConsentNote />
      <FormAlert message={alert} />
      <SubmitButton pending={pending} />
    </form>
  );
}
