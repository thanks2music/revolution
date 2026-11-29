import Form from 'next/form';
import { Search } from 'lucide-react';
import type { Ref } from 'react';

import { MAX_SEARCH_QUERY_LENGTH } from '@/lib/search/normalize';
import { SEARCH_PATH } from '@/lib/search/params';

/**
 * サイト全体の検索の入力欄 (one-more-time #427)。送ると `/search?q=…` へ移る。
 * `next/form` は GET のフォームを、ページを読み直さずに移す (JS が無い時は普通のフォームとして動く)。
 *
 * - home: ホームの「探す」(Figma v5 のホームの Hero の下)
 * - header: PC のヘッダー・SP のヘッダーの下に開く欄
 * - page: `/search` の上部 (SP)
 */
type Props = {
  variant: 'home' | 'header' | 'page';
  defaultValue?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** 入力欄の id (同じページに複数置く時に、ラベルを取り違えないように分ける) */
  id: string;
  /**
   * 検索の領域と入力欄の名前。同じページに検索の領域が 2 つ並ぶことがあるので (ホームの PC はヘッダーと「探す」、
   * SP の `/search` は開いたヘッダーの欄とページの欄)、置き場所ごとに違う名前にする (WAI-ARIA APG の landmark regions)
   */
  label: string;
};

export const SEARCH_PLACEHOLDER = '作品名・イベント名・会場で検索';

const frameClass: Record<Props['variant'], string> = {
  home: 'rounded-2xl border border-primary-300 bg-bg-elevated px-3.5 py-3 focus-within:border-primary-500',
  header: 'rounded-full border border-(--line-soft) bg-bg-tinted px-3 py-1.5 focus-within:border-primary-500',
  page: 'rounded-xl border border-(--line-soft) bg-bg-elevated px-3 py-2.5 focus-within:border-primary-500',
};

export function SearchBox({ variant, defaultValue = '', inputRef, id, label }: Props) {
  return (
    <Form action={SEARCH_PATH} role="search" aria-label={label} className="w-full">
      <div className={`flex items-center gap-2.5 transition-colors ${frameClass[variant]}`}>
        <Search aria-hidden="true" className="size-5 shrink-0 text-primary-600" />
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          ref={inputRef}
          id={id}
          type="search"
          name="q"
          defaultValue={defaultValue}
          placeholder={SEARCH_PLACEHOLDER}
          maxLength={MAX_SEARCH_QUERY_LENGTH}
          enterKeyHint="search"
          autoComplete="off"
          // iOS は 16px 未満の入力欄にフォーカスすると画面を拡大するので、16px にする
          className="min-w-0 flex-1 bg-transparent text-base text-ink-strong outline-none placeholder:text-ink-muted md:text-sm"
        />
        <button type="submit" className="sr-only">
          検索
        </button>
      </div>
    </Form>
  );
}
