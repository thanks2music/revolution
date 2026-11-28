import 'server-only';

import { AVATAR_WIDTHS } from '@revolution/schemas/profile-avatar';

import { variantKeys, type ReviewPhotoStorage } from '../photos/storage';

/**
 * プロフィール画像の物 (保管側・配信側) のキーと消し方 (one-more-time #171・#172)。画像の変換 (sharp) を
 * 持ち込まないよう、取り込み・審査の処理 (`./operations.ts`) から分けてある (管理アプリも使う)
 */

/** 1 つの画像の、保管側・配信側の物のキー全部 */
export function avatarVariantKeys(key: string): string[] {
  return variantKeys(key, AVATAR_WIDTHS);
}

/**
 * 画像の物を保管側と配信側から消す (外した・替えた・落ちた・BOSS が外した・退会の時)。配信側は CDN の
 * キャッシュも消える。退会の処理は、auth の会員を消す前にキーを読み、消した後にこれを呼ぶ (退会のトリガが
 * キーを空にするため)
 */
export async function deleteAvatarObjects(storage: ReviewPhotoStorage, key: string): Promise<void> {
  const keys = avatarVariantKeys(key);
  await Promise.all([storage.deleteStored(keys), storage.unpublish(keys)]);
}
