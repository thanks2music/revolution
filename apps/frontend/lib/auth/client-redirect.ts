/**
 * ブラウザからログイン・プロフィールの登録へ送る (島のボタンが使う)。
 *
 * 戻り先には pathname だけでなく query と hash も渡し、ログインの後に閲覧していた状態 (絞り込み・
 * ページ送り・アンカー) へ戻す。値はログインのページの sanitizeNextPath が同じオリジンの内部の
 * パスに正規化する (lib/auth/safe-redirect.ts)。
 */
export function goToLogin(hash?: `#${string}`) {
  // hash を渡すと、ログインの後にそこへ戻る (コメントの欄など。渡さなければ今の hash)
  const next = encodeURIComponent(
    window.location.pathname + window.location.search + (hash ?? window.location.hash)
  );
  window.location.assign(`/login?next=${next}`);
}

/** プロフィールの登録へ (ログイン済みで onboarding の途中の時)。終わるとマイページへ進む */
export function goToOnboarding() {
  window.location.assign('/onboarding');
}

/**
 * 会員でない結果 (Server Action の結果の needs) を受けた時の案内。hash はログインの後の戻り先 (goToLogin と同じ)
 */
export function redirectForMember(needs: 'login' | 'onboarding', hash?: `#${string}`) {
  if (needs === 'login') goToLogin(hash);
  else goToOnboarding();
}
