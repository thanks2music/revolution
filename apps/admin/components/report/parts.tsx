/** 通報の確認の画面 (口コミ・プロフィール画像) で共通の部品 */
export function Banner({
  tone,
  title,
  children,
}: {
  tone: 'danger' | 'warning';
  title: string;
  children: React.ReactNode;
}) {
  const colors =
    tone === 'danger'
      ? 'border-danger bg-danger-surface text-danger-ink'
      : 'border-warning bg-warning-surface text-warning-ink';
  return (
    <div role="alert" className={`border-b px-4 py-3.5 lg:px-6 ${colors}`}>
      <p className="text-[13px] font-bold">{title}</p>
      <div className="mt-1 text-xs">{children}</div>
    </div>
  );
}

/** 書けなかった時の知らせ (画面の下に固定) */
export function SaveFailedToast() {
  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-8 z-30 mx-auto flex max-w-md items-center gap-2 rounded-xl bg-danger-ink px-4 py-3 text-sm font-bold text-white shadow-lg"
    >
      <span aria-hidden>!</span>
      保存できませんでした。もう一度お試しください。
    </div>
  );
}
