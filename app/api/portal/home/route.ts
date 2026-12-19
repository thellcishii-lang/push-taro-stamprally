// app/api/portal/home/route.ts
// マルチテナント（参加者ポータル）のホーム取得: プロフィールと、参加中の
// プロジェクトのタイル（未読数・使えるクーポン数・通知オンオフ）、
// プロジェクトをまたいだチャットの集約（問い合わせ・参加者同士・
// 終了後も残る保持チャット）を返す。
// 本人確認は端末認証の ID トークンから導く memberId（lib/portal.ts）。
import { NextResponse } from 'next/server';
import {
  buildPortalTile,
  getPortalProfile,
  listPortalEventIds,
  resolvePortalMember,
  type PortalTile,
} from '@/lib/portal';
import { listThreadsForMember } from '@/lib/event-chat-store';
import { listMemberChatThreadsForMember } from '@/lib/member-chat-store';
import { buildMemberChatThreadView } from '@/lib/member-chat-view';
import { listPortalChatThreadsForMember } from '@/lib/portal-chat-archive';
import { listBlockedOtherMemberIds } from '@/lib/member-friend-store';

interface PortalChatThreadItem {
  id: string;
  kind: 'event' | 'member' | 'archived';
  eventId: string;
  eventName: string;
  title: string;
  lastMessageText: string;
  lastMessageAt: string;
  unread: number;
  href: string;
}

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  const { memberId } = auth;

  const profile = await getPortalProfile(memberId);
  const eventIds = await listPortalEventIds(memberId);

  const tiles = (
    await Promise.all(
      eventIds.map((eventId) => buildPortalTile(eventId, memberId, profile)),
    )
  ).filter((t): t is PortalTile => t !== null);

  // チャットの集約: 参加中プロジェクトの問い合わせ、参加者同士、
  // 終了後も残る保持チャットを1つの一覧に束ねる（新しい順）。
  // 本人キーはポータルと共通の端末認証キー。SMS 契約のプロジェクト
  // では問い合わせスレッドの本人キーが電話番号ハッシュのため、
  // ここには出てこない（ポータル連携自体が端末認証前提）。
  const tileNameByEventId = new Map(tiles.map((tile) => [tile.eventId, tile.name]));
  // ブロック関係の相手との参加者同士スレッドはポータルホームにも出さない
  // （取得に失敗したら従来どおり出す）。
  const blockedOthers = await listBlockedOtherMemberIds(memberId).catch(
    () => new Set<string>(),
  );
  const [liveThreads, memberViews, archivedThreads] = await Promise.all([
    Promise.all(
      eventIds.map(async (eventId) => {
        const threads = await listThreadsForMember(eventId, memberId).catch(
          () => [],
        );
        return threads.map((thread) => ({
          id: thread.id,
          kind: 'event' as const,
          eventId,
          eventName: tileNameByEventId.get(eventId) ?? '',
          title:
            thread.pairType === 'member-exhibitor'
              ? ''
              : (tileNameByEventId.get(eventId) ?? ''),
          lastMessageText: thread.lastMessageText,
          lastMessageAt: thread.lastMessageAt,
          unread: thread.unreadForMember,
          href: `/e/${eventId}/chat/${thread.id}`,
        }));
      }),
    ).then((groups) => groups.flat()),
    listMemberChatThreadsForMember(memberId)
      .then((threads) =>
        Promise.all(
          threads.map((thread) =>
            buildMemberChatThreadView(thread, memberId),
          ),
        ),
      )
      .then((views) =>
        views
          .filter(
            (view): view is NonNullable<typeof view> =>
              view !== null && !blockedOthers.has(view.otherMemberId),
          )
          .map((view) => {
            const eventId = view.sharedEventIds[0] ?? eventIds[0] ?? '';
            return {
              id: view.id,
              kind: 'member' as const,
              eventId,
              eventName: tileNameByEventId.get(eventId) ?? '',
              title: view.otherName,
              lastMessageText: view.lastMessageText,
              lastMessageAt: view.lastMessageAt,
              unread: view.unread,
              href: eventId
                ? `/e/${eventId}/chat/member/${view.id}`
                : `/e/${view.sharedEventIds[0] ?? ''}/chat/member/${view.id}`,
            };
          })
          .filter((item) => item.eventId !== ''),
      )
      .catch(() => []),
    listPortalChatThreadsForMember(memberId)
      .then((threads) =>
        threads.map((thread) => ({
          id: thread.id,
          kind: 'archived' as const,
          eventId: thread.eventId,
          eventName: thread.eventName,
          title: thread.exhibitorName ?? thread.eventName,
          lastMessageText: thread.lastMessageText,
          lastMessageAt: thread.lastMessageAt,
          unread: thread.unreadForMember,
          // 終了後の保持チャットは、元のプロジェクト画面が無くても
          // ポータル側の読み取り専用画面で開ける。
          href: `/portal/chat/${thread.id}`,
        })),
      )
      .catch(() => []),
  ]);

  const chatThreads: PortalChatThreadItem[] = [
    ...liveThreads,
    ...memberViews,
    ...archivedThreads,
  ]
    .sort(
      (a, b) =>
        b.lastMessageAt.localeCompare(a.lastMessageAt) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 50);
  const chatUnreadTotal = chatThreads.reduce(
    (sum, thread) => sum + thread.unread,
    0,
  );

  return NextResponse.json({
    profile,
    tiles,
    chat: { totalUnread: chatUnreadTotal, threads: chatThreads },
  });
}
