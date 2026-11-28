/**
 * @jest-environment node
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';
import type postgres from 'postgres';

import { avatarVariantKeys } from '@revolution/reviews/avatar/objects';
import {
  attachAvatar,
  readOwnAvatar,
  requestAvatarUpload,
} from '@revolution/reviews/avatar/operations';
import type { ModerationDeps } from '@revolution/reviews/moderation';
import { createFakePhotoStorage, type FakePhotoStorage } from '@revolution/reviews/photos/storage';
import {
  getImageReport,
  handleImageReports,
  listImageReportQueue,
} from '@revolution/reviews/reports';
import { localSql } from '@/test-support/local-supabase';
import {
  anonClient,
  createTestDataScope,
  signInAsMember,
  type TestDataScope,
  type TestMember,
} from '@/test-support/test-data';

/**
 * プロフィール画像の通報と、BOSS が外す処理 (one-more-time #172、migration 0032)。通報は公開サイトと同じく
 * service role で submit_profile_image_report を呼び、処理は admin の会員のログインで呼ぶ。
 * 画像の物は一時ディレクトリの偽の置き場所に置き、外した時に消えることを確かめる
 */
describe('プロフィール画像の通報', () => {
  let data: TestDataScope;
  let sql: postgres.Sql;
  let storage: FakePhotoStorage;
  let dir: string;
  let boss: TestMember;
  let bossDb: SupabaseClient;

  beforeAll(async () => {
    sql = localSql();
    dir = await mkdtemp(path.join(os.tmpdir(), 'profile-image-reports-it-'));
    storage = createFakePhotoStorage(dir);
  });
  afterAll(async () => {
    await sql.end();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    data = createTestDataScope();
    boss = await data.createMember({ admin: true });
    bossDb = await signInAsMember(boss);
  });
  afterEach(async () => {
    await data.cleanup();
  });

  const deps = (adminDb: SupabaseClient = bossDb): ModerationDeps => ({
    adminDb,
    serviceDb: data.admin,
    storage,
  });

  /** 公開中の口コミと、その投稿者の公開中の画像 (保管側と配信側に物を置く) */
  async function reviewWithAvatar(status: 'published' | 'pending' = 'published') {
    const review = await data.createReview();
    const key = `preview/profiles/${review.author.userId}/${randomUUID()}`;
    const keys = avatarVariantKeys(key);
    for (const variant of keys)
      await storage.putStored(variant, new Uint8Array([1, 2, 3]), 'image/webp');
    await storage.publish(keys);
    const { error } = await data.admin
      .from('profiles')
      .update({ avatar_key: key, avatar_status: status })
      .eq('id', review.author.userId);
    if (error) throw error;
    return { ...review, key };
  }

  function submit(
    reviewId: number,
    reporter: { profileId?: string; deviceId?: string },
    reason = 'personal_info'
  ) {
    return data.admin.rpc('submit_profile_image_report', {
      p_review_id: reviewId,
      p_reason_code: reason,
      p_reporter_profile_id: reporter.profileId ?? null,
      p_reporter_device_id: reporter.deviceId ?? null,
    });
  }

  it('未ログイン (端末) でも会員でも通報でき、同じ人の未処理の通報は 1 件にまとまる', async () => {
    const { reviewId, author } = await reviewWithAvatar();
    const device = randomUUID();
    expect((await submit(reviewId, { deviceId: device })).data).toBe('accepted');
    expect((await submit(reviewId, { deviceId: device }, 'spam')).data).toBe('duplicate');
    const member = await data.createMember();
    expect((await submit(reviewId, { profileId: member.userId }, 'abuse')).data).toBe('accepted');

    const rows = await sql`
      select target_type, target_profile_id, review_id, reason_code, status
      from public.review_reports where target_profile_id = ${author.userId} order by id`;
    expect(rows).toEqual([
      expect.objectContaining({
        target_type: 'profile_image',
        review_id: null,
        reason_code: 'personal_info',
        status: 'open',
      }),
      expect.objectContaining({
        target_type: 'profile_image',
        reason_code: 'abuse',
        status: 'open',
      }),
    ]);
  });

  it('画像が公開中でない・口コミが公開中でない・自分の画像は受けない。理由は画像向けの 5 つだけ', async () => {
    const pending = await reviewWithAvatar('pending');
    expect((await submit(pending.reviewId, { deviceId: randomUUID() })).data).toBe('not_found');

    const noImage = await data.createReview();
    expect((await submit(noImage.reviewId, { deviceId: randomUUID() })).data).toBe('not_found');

    const own = await reviewWithAvatar();
    expect((await submit(own.reviewId, { profileId: own.author.userId })).data).toBe('not_found');

    // 口コミ向けの理由 (転売の呼びかけ) は表の CHECK が断る
    expect((await submit(own.reviewId, { deviceId: randomUUID() }, 'resale')).error?.code).toBe(
      '23514'
    );

    // 口コミが公開中でなくなったら受けない
    await data.admin.from('reviews').update({ status: 'pending' }).eq('id', own.reviewId);
    expect((await submit(own.reviewId, { deviceId: randomUUID() })).data).toBe('not_found');
  });

  it('anon と一般の会員は、通報の関数も管理の関数も呼べない', async () => {
    const { reviewId, author } = await reviewWithAvatar();
    const anonResult = await anonClient().rpc('submit_profile_image_report', {
      p_review_id: reviewId,
      p_reason_code: 'other',
      p_reporter_profile_id: null,
      p_reporter_device_id: randomUUID(),
    });
    expect(anonResult.error).not.toBeNull();

    const member = await data.createMember();
    const memberDb = await signInAsMember(member);
    expect(await listImageReportQueue(memberDb)).toEqual({ kind: 'forbidden' });
    expect(await getImageReport({ adminDb: memberDb, storage }, author.userId)).toEqual({
      kind: 'forbidden',
    });
    expect(
      await handleImageReports(deps(memberDb), {
        profileId: author.userId,
        reportIds: [1],
        outcome: 'remove',
        seenKey: null,
      })
    ).toEqual({ kind: 'forbidden' });
  });

  it('一覧は会員ごとにまとめ、1 件の取得は今の画像と未処理の通報を返す', async () => {
    const { reviewId, author } = await reviewWithAvatar();
    await submit(reviewId, { deviceId: randomUUID() }, 'personal_info');
    await submit(reviewId, { deviceId: randomUUID() }, 'personal_info');
    await submit(reviewId, { deviceId: randomUUID() }, 'other');

    const queue = await listImageReportQueue(bossDb);
    if (queue.kind !== 'ok') throw new Error(queue.kind);
    const item = queue.items.find(row => row.profileId === author.userId);
    expect(item).toMatchObject({
      hasImage: true,
      reportCount: 3,
      reasons: [
        { code: 'personal_info', count: 2 },
        { code: 'other', count: 1 },
      ],
    });

    const detail = await getImageReport({ adminDb: bossDb, storage }, author.userId);
    if (detail.kind !== 'ok') throw new Error(detail.kind);
    expect(detail.report.imageUrl).toContain('256.webp');
    expect(detail.report.removedAt).toBeNull();
    expect(detail.report.openReports).toHaveLength(3);
  });

  it('外すと、列が removed になり、保管側と配信側の物が消え、以後は設定できない。後から来た通報は残る', async () => {
    const { reviewId, author, key } = await reviewWithAvatar();
    await submit(reviewId, { deviceId: randomUUID() });
    const detail = await getImageReport({ adminDb: bossDb, storage }, author.userId);
    if (detail.kind !== 'ok') throw new Error(detail.kind);
    const seen = detail.report.openReports.map(report => report.id);
    // 画面を開いた後に届いた通報
    await submit(reviewId, { deviceId: randomUUID() }, 'spam');

    expect(
      await handleImageReports(deps(), {
        profileId: author.userId,
        reportIds: seen,
        outcome: 'remove',
        seenKey: detail.report.seenKey,
      })
    ).toEqual({ kind: 'applied', action: 'image_removed' });

    expect(await readOwnAvatar(data.admin, author.userId)).toMatchObject({
      status: 'removed',
      key: null,
      reasonCode: null,
      removed: true,
    });
    const [row] = await sql`
      select avatar_public_key, avatar_removed_at from public.profiles where id = ${author.userId}`;
    expect(row.avatar_public_key).toBeNull();
    expect(row.avatar_removed_at).not.toBeNull();
    for (const variant of avatarVariantKeys(key)) {
      expect(await storage.readStored(variant)).toBeNull();
      expect(await storage.readPublic(variant)).toBeNull();
    }

    const reports = await sql`
      select status, actions, handled_by from public.review_reports
      where target_profile_id = ${author.userId} order by id`;
    expect(reports[0]).toMatchObject({
      status: 'handled',
      actions: ['image_removed'],
      handled_by: expect.any(String),
    });
    expect(reports[1]).toMatchObject({ status: 'open' });

    // 本人は画像を設定できない (アプリの処理も、DB の CHECK も)
    const ctx = { db: data.admin, storage, prefix: 'preview/' };
    expect(
      await requestAvatarUpload(ctx, {
        profileId: author.userId,
        file: { contentType: 'image/jpeg', size: 10 },
      })
    ).toEqual({ kind: 'removed' });
    expect(await attachAvatar(ctx, { profileId: author.userId, imageId: randomUUID() })).toEqual({
      kind: 'removed',
    });
    const { error } = await data.admin
      .from('profiles')
      .update({ avatar_key: `preview/profiles/${author.userId}/x`, avatar_status: 'pending' })
      .eq('id', author.userId);
    expect(error?.code).toBe('23514');
  });

  it('問題なしは通報を閉じるだけ。もう閉じた通報なら superseded', async () => {
    const { reviewId, author, key } = await reviewWithAvatar();
    await submit(reviewId, { deviceId: randomUUID() });
    const detail = await getImageReport({ adminDb: bossDb, storage }, author.userId);
    if (detail.kind !== 'ok') throw new Error(detail.kind);
    const ids = detail.report.openReports.map(report => report.id);

    expect(
      await handleImageReports(deps(), {
        profileId: author.userId,
        reportIds: ids,
        outcome: 'dismiss',
        seenKey: detail.report.seenKey,
      })
    ).toEqual({ kind: 'applied', action: 'image_dismissed' });
    expect(await readOwnAvatar(data.admin, author.userId)).toMatchObject({
      status: 'published',
      key,
    });
    expect(await storage.readPublic(avatarVariantKeys(key)[0])).not.toBeNull();

    // 別のタブで同じ通報を処理した
    expect(
      await handleImageReports(deps(), {
        profileId: author.userId,
        reportIds: ids,
        outcome: 'remove',
        seenKey: detail.report.seenKey,
      })
    ).toEqual({ kind: 'superseded' });
    expect(await readOwnAvatar(data.admin, author.userId)).toMatchObject({ status: 'published' });
  });

  it('BOSS が見た後に本人が画像を替えていたら、外さずに superseded を返す', async () => {
    const { reviewId, author } = await reviewWithAvatar();
    await submit(reviewId, { deviceId: randomUUID() });
    const detail = await getImageReport({ adminDb: bossDb, storage }, author.userId);
    if (detail.kind !== 'ok') throw new Error(detail.kind);
    // 見た後に、本人が別の画像に替えた (審査中)
    const replaced = `preview/profiles/${author.userId}/${randomUUID()}`;
    await data.admin
      .from('profiles')
      .update({ avatar_key: replaced, avatar_status: 'pending' })
      .eq('id', author.userId);

    expect(
      await handleImageReports(deps(), {
        profileId: author.userId,
        reportIds: detail.report.openReports.map(report => report.id),
        outcome: 'remove',
        seenKey: detail.report.seenKey,
      })
    ).toEqual({ kind: 'superseded' });
    expect(await readOwnAvatar(data.admin, author.userId)).toMatchObject({
      status: 'pending',
      key: replaced,
      removed: false,
    });
  });

  it('今は公開中の画像が無くても、外して以後の設定を止められる', async () => {
    const { reviewId, author } = await reviewWithAvatar();
    await submit(reviewId, { deviceId: randomUUID() });
    // 処理の前に本人が画像を外した
    await data.admin
      .from('profiles')
      .update({ avatar_key: null, avatar_status: null })
      .eq('id', author.userId);

    const detail = await getImageReport({ adminDb: bossDb, storage }, author.userId);
    if (detail.kind !== 'ok') throw new Error(detail.kind);
    expect(detail.report.imageUrl).toBeNull();

    expect(
      await handleImageReports(deps(), {
        profileId: author.userId,
        reportIds: detail.report.openReports.map(report => report.id),
        outcome: 'remove',
        seenKey: detail.report.seenKey,
      })
    ).toEqual({ kind: 'applied', action: 'image_removed' });
    expect(await readOwnAvatar(data.admin, author.userId)).toMatchObject({
      status: 'removed',
      removed: true,
    });
  });
});
