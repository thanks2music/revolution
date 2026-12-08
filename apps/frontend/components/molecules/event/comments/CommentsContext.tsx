'use client';

/**
 * 企画のページのコメントの島が共有する状態 (閲覧者・いいね・直した本文・消した物)。
 *
 * - ページは ISR のまま描き、閲覧者の状態 (いいねした物・自分の物・自分の非表示のコメント) はマウントの後に
 *   1 回だけ取る (口コミの「参考になった」と同じ)。取れるまでは、いいね・返信・「…」を押させない
 * - 並べ替えで一覧を読み直しても、押したいいね・直した本文・消した物は保つ (ここが持つ)
 * - 時刻はマウントの後に「3時間前」の形にする (サーバーで描いた時刻は ISR で古くなるので、日付だけ出す)
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { getEventCommentViewerState, setEventCommentLike } from '@/actions/event-comment';
import { goToLogin, goToOnboarding } from '@/lib/auth/client-redirect';
import {
  emptyEventCommentViewerState,
  type EventCommentViewerState,
} from '@/lib/event/comment-types';
import { EVENT_COMMENTS_ANCHOR } from '@/lib/event/comment-view';

type LikeEntry = { liked: boolean; count: number };

type CommentsContextValue = {
  eventId: number;
  /** 今の時刻。マウントの前は null (時刻は日付で出す) */
  now: number | null;
  /** null は取っている途中 */
  viewer: EventCommentViewerState | null;
  isOwn: (id: number) => boolean;
  /** 自分の非表示のコメントの本文 (本人にだけ見せる)。非表示でなければ null */
  ownHiddenBody: (id: number) => string | null;
  likeOf: (id: number, count: number) => LikeEntry;
  toggleLike: (id: number, current: LikeEntry) => Promise<string | null>;
  /** 直した本文 (この画面で直した物だけ) */
  editedBody: (id: number) => string | undefined;
  setEditedBody: (id: number, body: string) => void;
  isDeleted: (id: number) => boolean;
  /** 消した。見えていた物 (counted) なら、見出しの件数も 1 つ減らす (非表示の物は数えていない) */
  markDeleted: (id: number, counted: boolean) => void;
  /** 書いた。自分の物に加え、見出しの件数を 1 つ増やす */
  markPosted: (id: number) => void;
  /** 見出しの件数 (見えるコメントと返信)。サーバーで読めず分からない時は null (数を出さない) */
  count: number | null;
  /** 今日の上限に達した (書く欄を閉じて案内を出す) */
  dailyLimitReached: boolean;
  setDailyLimitReached: () => void;
  /**
   * 会員でないと分かっている時は、ログインかプロフィールの登録へ送って false を返す。
   * 分からない時 (取れなかった) は true (Server Action の結果で案内を決める)
   */
  ensureMember: () => boolean;
};

const CommentsContext = createContext<CommentsContextValue | null>(null);

export function useComments(): CommentsContextValue {
  const value = useContext(CommentsContext);
  if (!value) throw new Error('useComments must be used inside CommentsProvider');
  return value;
}

/** 会員でない結果を受けた時の案内 (Server Action の結果の needs) */
export function redirectForMember(needs: 'login' | 'onboarding'): void {
  if (needs === 'login') goToLogin(`#${EVENT_COMMENTS_ANCHOR}`);
  else goToOnboarding();
}

export function CommentsProvider(props: {
  eventId: number;
  /** サーバーで数えた件数。読めなかった時は null */
  initialCount: number | null;
  children: ReactNode;
}) {
  const { eventId } = props;
  const [viewer, setViewer] = useState<EventCommentViewerState | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [likes, setLikes] = useState<Map<number, LikeEntry>>(new Map());
  const [edited, setEdited] = useState<Map<number, string>>(new Map());
  const [deleted, setDeleted] = useState<Set<number>>(new Set());
  const [posted, setPosted] = useState<Set<number>>(new Set());
  // 見出しの件数は、最初に描いた値に、この画面で書いた・消した数を足し引きする。書く・直す・消すの Server Action は
  // revalidatePath でこのページを読み直させ、props の件数も新しくなる。それに足し引きすると二重に数えるので、
  // 最初の値で止める (一覧も同じく、最初に受け取った物から始めて、この画面で変えた物を重ねる)
  const [baseCount] = useState(props.initialCount);
  const [countDelta, setCountDelta] = useState(0);
  const [dailyLimitReached, setDailyLimit] = useState(false);
  const inFlight = useRef(new Set<number>());

  useEffect(() => {
    let active = true;
    setNow(Date.now());
    // 1 分ごとに「N分前」を進める
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    getEventCommentViewerState(eventId)
      .then(state => active && setViewer(state))
      // 取れなくても操作させる (案内は Server Action の結果で分かる)
      .catch(() => active && setViewer(emptyEventCommentViewerState('unknown')));
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [eventId]);

  const own = useMemo(() => new Set([...(viewer?.own ?? []), ...posted]), [viewer, posted]);
  const liked = useMemo(() => new Set(viewer?.liked), [viewer]);
  const hiddenBodies = useMemo(
    () => new Map((viewer?.ownHidden ?? []).map(item => [item.id, item.body])),
    [viewer]
  );

  const ensureMember = useCallback(() => {
    if (viewer?.viewer === 'login' || viewer?.viewer === 'onboarding') {
      redirectForMember(viewer.viewer);
      return false;
    }
    return true;
  }, [viewer]);

  const setLike = useCallback((id: number, entry: LikeEntry) => {
    setLikes(current => new Map(current).set(id, entry));
  }, []);

  const toggleLike = useCallback(
    async (id: number, current: LikeEntry): Promise<string | null> => {
      if (inFlight.current.has(id) || !ensureMember()) return null;
      const next = !current.liked;
      inFlight.current.add(id);
      setLike(id, { liked: next, count: Math.max(0, current.count + (next ? 1 : -1)) });
      try {
        const result = await setEventCommentLike(id, next);
        if (result.ok) {
          setLike(id, { liked: result.liked, count: result.count });
          return null;
        }
        setLike(id, current);
        if ('needs' in result) redirectForMember(result.needs);
        return result.error;
      } catch {
        setLike(id, current);
        return '保存できませんでした。通信を確かめて、もう一度お試しください';
      } finally {
        inFlight.current.delete(id);
      }
    },
    [ensureMember, setLike]
  );

  const value = useMemo<CommentsContextValue>(
    () => ({
      eventId,
      now,
      viewer,
      isOwn: id => own.has(id),
      ownHiddenBody: id => hiddenBodies.get(id) ?? null,
      likeOf: (id, count) => likes.get(id) ?? { liked: liked.has(id), count },
      toggleLike,
      editedBody: id => edited.get(id),
      setEditedBody: (id, body) => setEdited(current => new Map(current).set(id, body)),
      isDeleted: id => deleted.has(id),
      markDeleted: (id, counted) => {
        setDeleted(current => new Set(current).add(id));
        if (counted) setCountDelta(delta => delta - 1);
      },
      markPosted: id => {
        setPosted(current => new Set(current).add(id));
        setCountDelta(delta => delta + 1);
      },
      count: baseCount === null ? null : Math.max(0, baseCount + countDelta),
      dailyLimitReached,
      setDailyLimitReached: () => setDailyLimit(true),
      ensureMember,
    }),
    [
      eventId,
      now,
      viewer,
      own,
      hiddenBodies,
      likes,
      liked,
      toggleLike,
      edited,
      deleted,
      baseCount,
      countDelta,
      dailyLimitReached,
      ensureMember,
    ]
  );

  return <CommentsContext.Provider value={value}>{props.children}</CommentsContext.Provider>;
}
