import type { AvatarView } from '@revolution/reviews/avatar/view';

/**
 * 企画のコメントの、画面に渡す形 (`lib/event/comments.ts` が関数の返り値から作る)。
 * ブラウザの部品と Server Action の両方が読むので、server-only のファイルから分けてある
 */

/** 書いた人。退会した会員は name・username・avatar が null (画面では「退会済みユーザー」) */
export type EventCommentAuthor = {
  name: string | null;
  username: string | null;
  /** 公開中のプロフィール画像 (配信側の URL。サーバーで作る)。無ければ null */
  avatar: AvatarView | null;
  /** プロフィールのページがある (口コミを公開している)。名前をリンクにするかに使う */
  hasPublicProfile: boolean;
};

export type EventCommentReply = {
  id: number;
  parentId: number;
  body: string;
  createdAt: string;
  edited: boolean;
  likeCount: number;
  author: EventCommentAuthor;
};

/** 書いた直後のコメントか返信 (画面に先に足す。parentId は返信の時だけ) */
export type NewEventComment = Omit<EventCommentReply, 'parentId'> & { parentId: number | null };

/**
 * 企画のコメント (返信を除く)。state が visible でない (消した・非表示) 物は、返信が残っている時だけ来る。
 * その時は body と author が null、likeCount が 0 (置き換えの表示を出す)
 */
export type EventComment = {
  id: number;
  state: 'visible' | 'deleted' | 'hidden';
  body: string | null;
  createdAt: string;
  edited: boolean;
  likeCount: number;
  /** 見える返信の数 */
  replyCount: number;
  author: EventCommentAuthor | null;
  /** 最初に出す返信 (古い順) */
  replies: EventCommentReply[];
};

/** total = 並べられるコメントの数 (返信を除く。ページに関係なく) */
export type EventCommentPage = { comments: EventComment[]; total: number };

/**
 * 企画のページの閲覧者の状態。member = 書ける・押せる / login・onboarding = 操作するとそこへ案内する /
 * unknown = 読めなかった
 */
export type EventCommentViewerState = {
  viewer: 'member' | 'login' | 'onboarding' | 'unknown';
  /** いいねしたコメントと返信 */
  liked: number[];
  /**
   * 自分のコメントと返信 (消していない物。非表示の物も含む: 消すことはできる)。
   * 非表示の物は直せないので、操作を出す時は ownHidden を先に見る
   */
  own: number[];
  /** 自分の非表示のコメント (「あなたにだけ見えています」。一覧には本文が来ないため) */
  ownHidden: Array<{ id: number; parentId: number | null; body: string; createdAt: string }>;
};

export function emptyEventCommentViewerState(
  viewer: EventCommentViewerState['viewer']
): EventCommentViewerState {
  return { viewer, liked: [], own: [], ownHidden: [] };
}

/** マイページの「自分のコメント」の 1 件 */
export type MyEventComment = {
  id: number;
  parentId: number | null;
  body: string;
  createdAt: string;
  edited: boolean;
  /** 通報を受けて、本人以外には見えていない */
  hidden: boolean;
  likeCount: number;
  replyCount: number;
  event: { id: number; name: string; primaryCategory: { slug: string } };
  /** 返信なら、返信先を書いた人の名前 (退会していれば null) */
  replyToName: string | null;
};

export type MyEventCommentPage = { comments: MyEventComment[]; total: number };
