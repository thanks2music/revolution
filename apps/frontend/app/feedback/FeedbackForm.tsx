'use client';

import { useState } from 'react';

import {
  FEEDBACK_CATEGORIES,
  type FeedbackCategory,
} from '@revolution/schemas/site-message-constants';

import { submitFeedbackMessage } from '@/actions/site-message';
import {
  BodyField,
  ChoiceCards,
  SentPanel,
  SiteMessageForm,
  TextField,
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
 * URL の欄は種別を変えると消えるので、書いた値を state で持つ (開催の追加と不具合の報告を行き来しても消さない)
 */
export function FeedbackForm() {
  const [category, setCategory] = useState<FeedbackCategory | ''>('');
  const [url, setUrl] = useState('');
  const [sent, setSent] = useState(false);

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

  const urlField = category ? URL_FIELD[category] : undefined;

  return (
    <SiteMessageForm action={submitFeedbackMessage} onSent={() => setSent(true)}>
      {({ errors, describedBy }) => (
        <>
          <ChoiceCards
            name="category"
            options={FEEDBACK_CATEGORIES}
            value={category}
            onChange={setCategory}
            error={errors.category}
          />

          {urlField && (
            <TextField
              name="url"
              type="url"
              label={urlField.label}
              required={urlField.required}
              defaultValue={url}
              help={urlField.help}
              onChange={setUrl}
              errors={errors}
              describedBy={describedBy}
            />
          )}

          <BodyField rows={5} errors={errors} describedBy={describedBy} />

          {category === 'bug' && (
            <p className="rounded-xl bg-bg-tinted px-4 py-3 text-sm leading-[1.7] text-primary-700">
              不具合の調査のため、お使いのブラウザと端末の種類 (例: iPhone / Safari 18)
              を添えて送ります。プライバシーポリシーに沿って扱います。
            </p>
          )}

          <TextField
            name="email"
            type="email"
            label="メールアドレス"
            required={false}
            help="詳しく伺いたい時だけご連絡します。"
            errors={errors}
            describedBy={describedBy}
          />
        </>
      )}
    </SiteMessageForm>
  );
}
