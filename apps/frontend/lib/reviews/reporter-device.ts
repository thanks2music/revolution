import 'server-only';

import { randomUUID } from 'node:crypto';

import { cookies } from 'next/headers';
import { z } from 'zod';

import { getCurrentMember } from '@/lib/auth/member';

/** 未ログインの通報の端末の印。乱数だけで、ほかの情報は持たない (口コミ・画像・企画のコメントの通報で共通) */
const REPORTER_DEVICE_COOKIE = 'review_reporter';
const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * 未ログインで通報した人の端末の印 (cookie の乱数)。無いか形が違えば作り直す。
 * 同じ端末から同じ対象への未処理の通報を 1 件にまとめるのに使う。Server Action の中でだけ呼ぶ
 */
export async function reporterDeviceId(): Promise<string> {
  const store = await cookies();
  const current = store.get(REPORTER_DEVICE_COOKIE)?.value;
  if (current && z.uuid().safeParse(current).success) return current;

  const created = randomUUID();
  store.set(REPORTER_DEVICE_COOKIE, created, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_MAX_AGE,
  });
  return created;
}

/** 通報した人: 会員なら profiles.id、未ログインなら端末の印 (どちらか一方)。Server Action の中でだけ呼ぶ */
export async function currentReporter(): Promise<
  { profileId: string; deviceId: null } | { profileId: null; deviceId: string }
> {
  const member = await getCurrentMember();
  return member.ok
    ? { profileId: member.profileId, deviceId: null }
    : { profileId: null, deviceId: await reporterDeviceId() };
}
