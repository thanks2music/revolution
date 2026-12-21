'use client';

import { useState } from 'react';

import {
  CONTACT_CATEGORIES,
  type ContactCategory,
} from '@revolution/schemas/site-message-constants';

import { submitContactMessage } from '@/actions/site-message';
import {
  BodyField,
  ChoiceCards,
  SentPanel,
  SiteMessageForm,
  TextField,
} from '@/components/molecules/site-message/FormParts';

/** お問い合わせのフォーム (Figma v5 B-1〜B-3)。ログイン中は登録のメールアドレスを入れておく */
export function ContactForm({ memberEmail }: { memberEmail: string | null }) {
  const [category, setCategory] = useState<ContactCategory | ''>('');
  const [sentTo, setSentTo] = useState<string | null>(null);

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

  return (
    <SiteMessageForm
      action={submitContactMessage}
      onSent={formData => setSentTo(String(formData.get('email') ?? '').trim())}
    >
      {({ errors, describedBy }) => (
        <>
          <ChoiceCards
            name="category"
            options={CONTACT_CATEGORIES}
            value={category}
            onChange={setCategory}
            error={errors.category}
          />
          <TextField
            name="email"
            type="email"
            label="メールアドレス"
            required
            defaultValue={memberEmail ?? ''}
            help={
              <>
                {memberEmail ? 'ログイン中のため、登録のアドレスを入れています。' : null}
                回答はこのアドレスにお送りします。
              </>
            }
            errors={errors}
            describedBy={describedBy}
          />
          <TextField
            name="url"
            type="url"
            label="該当するページの URL"
            required={false}
            errors={errors}
            describedBy={describedBy}
          />
          <BodyField rows={6} errors={errors} describedBy={describedBy} />
        </>
      )}
    </SiteMessageForm>
  );
}
