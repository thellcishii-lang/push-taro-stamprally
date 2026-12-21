// app/api/events/[eventId]/chat/route.ts
// 参加者向けチャットのサマリー（認証必須）。
// 参加者アプリのチャットボタン／チャット画面が最初に読む:
// - チャットの出し方（マスター・表示・機能オンオフ）
// - 自分の問い合わせスレッド（未読数つき）
// - 参加店ごとのチャット可否（有料モードの有効化フラグを反映）
// 特設サイト（本家）向けの契約は lib/event-chat.ts と
// /api/events/[eventId]/public の chat 項目を参照。
//
// 本人キーの扱い（スタンプラリー固有）: プロジェクト内のチャットは
// プロジェクト側の本人キー（auth.memberId。SMS 契約では電話番号
// ハッシュ）で引く。プロジェクトをまたぐ参加者同士のチャットと
// 友達は、ポータルと同じ端末認証の本人キー（deviceMemberId）で引く。
// SMS プロジェクトでは参加登録の照合（subscribers/{deviceMemberId}）
// が合わないため、友達・参加者同士チャットは使えない（ポータルと
// 同じ扱い）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import {
  deviceMemberIdFromRequest,
  memberIdFromRequest,
} from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { listExhibitors } from '@/lib/event-coupon';
import { listPublicShops } from '@/lib/event-shop';
import { appChatVisible } from '@/lib/event-site';
import {
  SITE_OPEN_ROOM_ID,
  shopChatAvailable,
  shopOpenChatAvailable,
} from '@/lib/event-chat';
import {
  getChatProfileIconUrl,
  getExhibitorChatActive,
  listOpenChatMessages,
  listThreadsForMember,
} from '@/lib/event-chat-store';
import { resolveChatIdentity } from '@/lib/member-chat';
import { listMemberChatThreadsForMember } from '@/lib/member-chat-store';
import { buildMemberChatThreadView } from '@/lib/member-chat-view';
import { resolveMemberDisplayNames } from '@/lib/member-display-name';
import {
  ensureMemberFriendSettings,
  getMemberFriendSettings,
  listBlockedOtherMemberIds,
  listMemberFriendBlocks,
  listMemberFriendships,
} from '@/lib/member-friend-store';
import {
  buildMemberFriendBlockView,
  buildMemberFriendView,
} from '@/lib/member-friend-view';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  const chat = event.chat;

  // 参加者同士のチャット・友達の本人キーは端末認証のキー（ポータルと共通）。
  // ブロック判定もこのキー空間で行い、ブロック関係の相手は
  // プレビュー・友達・1対1のいずれにも出さない。
  const deviceAuth = await deviceMemberIdFromRequest(request);
  const identity =
    'error' in deviceAuth
      ? null
      : resolveChatIdentity(deviceAuth.memberId);
  const blockedOthers = identity
    ? await listBlockedOtherMemberIds(identity.identityKey)
    : new Set<string>();

  const [threads, exhibitors, publicShops] = await Promise.all([
    listThreadsForMember(eventId, auth.memberId),
    listExhibitors(eventId),
    listPublicShops(db, eventId),
  ]);
  const exhibitorById = new Map(exhibitors.map((e) => [e.id, e]));

  // ハブに出す参加店は公開中（掲載設定オン＋課金停止でない）の店だけ。
  // 表示名は公開プロフィールの表示名（未設定なら登録名）を使う。
  const shops = await Promise.all(
    publicShops.map(async (shop) => {
      const exhibitor = exhibitorById.get(shop.exhibitorId);
      const active =
        chat.shopMode === 'paid'
          ? await getExhibitorChatActive(eventId, shop.exhibitorId)
          : false;
      const openAvailable = shopOpenChatAvailable(chat, active);
      // トーク一覧の「新着順」に使う、その店のオープンチャットの最新発言
      // （ブロック相手の発言はプレビューにも出さない）
      const latestOpen = openAvailable
        ? (
            await listOpenChatMessages(eventId, shop.exhibitorId, { limit: 50 })
          ).find((message) => !blockedOthers.has(message.memberId))
        : undefined;
      return {
        exhibitorId: shop.exhibitorId,
        name: shop.profile.displayName,
        comment: exhibitor?.chatComment ?? '',
        iconUrl: exhibitor?.chatIconUrl ?? null,
        inquiryAvailable: shopChatAvailable(chat, active),
        openAvailable,
        openLastMessageText: latestOpen?.text ?? '',
        openLastMessageAt: latestOpen?.createdAt ?? '',
      };
    }),
  );

  // トーク一覧（ハブ）用の追加情報: 全体ルームの最新発言。
  // ハブは行を最新活動順に並べるため、ここでまとめて返す
  // （行の出し分けは各機能のオンオフに従う）。
  const siteRoomAvailable = chat.enabled && chat.openEnabled;
  const latestSiteOpen = siteRoomAvailable
    ? (
        await listOpenChatMessages(eventId, SITE_OPEN_ROOM_ID, { limit: 50 })
      ).find((message) => !blockedOthers.has(message.memberId))
    : undefined;

  const exhibitorNames = new Map(
    publicShops.map((s) => [s.exhibitorId, s.profile.displayName]),
  );
  const threadViews = threads.map((thread) => ({
    id: thread.id,
    pairType: thread.pairType,
    exhibitorId: thread.exhibitorId,
    exhibitorName: thread.exhibitorId
      ? (exhibitorNames.get(thread.exhibitorId) ??
        exhibitorById.get(thread.exhibitorId)?.name ??
        '')
      : null,
    status: thread.status,
    lastMessageText: thread.lastMessageText,
    lastSender: thread.lastSender,
    lastMessageAt: thread.lastMessageAt,
    unread: thread.unreadForMember,
  }));

  // 登録済みかどうか（投稿可否の目安として画面側が使う）
  const subscriberSnap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(auth.memberId)
    .get();

  // 自分のチャットアイコン（アイコン変更欄の現在値表示用）
  const myIconUrl = await getChatProfileIconUrl(eventId, auth.memberId);
  // 自分の表示名（設定画面の現在値表示用。正本で解決する。
  // ポータル名は端末キー、チャットプロフィール名はプロジェクト側
  // キーで持つため、両キーを引いて端末キー側を優先する）
  const myDisplayNames = await resolveMemberDisplayNames(eventId, [
    auth.memberId,
    ...(identity ? [identity.identityKey] : []),
  ]);
  const myName =
    (identity ? myDisplayNames.get(identity.identityKey) : undefined) ??
    myDisplayNames.get(auth.memberId) ??
    '';

  // 参加者同士のチャット（プロジェクトの外にあるスレッド）。
  // 友達の前提になる参加登録は、端末キーの購読者レコードで判定する
  // （端末認証のプロジェクトでは auth.memberId と同じ値になる）。
  const deviceRegistered = identity
    ? (
        await db
          .collection('events')
          .doc(eventId)
          .collection(EVENT_SUBCOLLECTIONS.subscribers)
          .doc(identity.identityKey)
          .get()
      ).exists
    : false;
  const memberThreads = identity
    ? (
        await Promise.all(
          (
            await listMemberChatThreadsForMember(identity.identityKey)
          ).map((thread) =>
            buildMemberChatThreadView(thread, identity.identityKey),
          ),
        )
      ).filter(
        (view): view is NonNullable<typeof view> =>
          view !== null && !blockedOthers.has(view.otherMemberId),
      )
    : [];
  const memberUnread = memberThreads.reduce((sum, t) => sum + t.unread, 0);

  // 友達（QR 即接続・全体チャットからの申請）。設定の既定は
  // 申請を受けない。QR コードは参加登録済みの本人にだけ発行する。
  const friendSettings = identity
    ? deviceRegistered
      ? await ensureMemberFriendSettings(identity.identityKey)
      : await getMemberFriendSettings(identity.identityKey)
    : { acceptRequests: false, friendCode: '' };
  const threadIdByOtherMemberId = new Map(
    memberThreads.map((thread) => [thread.otherMemberId, thread.id]),
  );
  const friendViews = identity
    ? (
        await Promise.all(
          (await listMemberFriendships(identity.identityKey)).map(
            (friendship) =>
              buildMemberFriendView(
                friendship,
                identity.identityKey,
                threadIdByOtherMemberId,
              ),
          ),
        )
      ).filter(
        (view): view is NonNullable<typeof view> =>
          view !== null && !blockedOthers.has(view.otherMemberId),
      )
    : [];
  // ブロック一覧（自分がブロックしている相手だけ）
  const blockedMembers = identity
    ? (
        await Promise.all(
          (await listMemberFriendBlocks(identity.identityKey)).map((block) =>
            buildMemberFriendBlockView(block, identity.identityKey),
          ),
        )
      ).filter((view) => view !== null)
    : [];
  const friends = friendViews.filter((view) => view.status === 'accepted');
  const friendRequests = friendViews.filter(
    (view) => view.status === 'pending' && !view.outgoing,
  );
  const outgoingFriendRequests = friendViews.filter(
    (view) => view.status === 'pending' && view.outgoing,
  );

  return NextResponse.json({
    chat: {
      enabled: chat.enabled,
      inquiryEnabled: chat.inquiryEnabled,
      openEnabled: chat.openEnabled,
      shopMode: chat.shopMode,
      shopOpenEnabled: chat.shopOpenEnabled,
    },
    visible: appChatVisible(chat),
    registered: subscriberSnap.exists,
    threads: threadViews,
    memberThreads,
    friendSettings: {
      acceptRequests: friendSettings.acceptRequests,
      friendCode: friendSettings.friendCode,
    },
    friends,
    friendRequests,
    outgoingFriendRequests,
    blockedMembers,
    friendRequestCount: friendRequests.length,
    totalUnread:
      threadViews.reduce((sum, t) => sum + t.unread, 0) +
      memberUnread +
      friendRequests.length,
    shops,
    siteRoom: {
      roomId: SITE_OPEN_ROOM_ID,
      available: siteRoomAvailable,
      lastMessageText: latestSiteOpen?.text ?? '',
      lastMessageAt: latestSiteOpen?.createdAt ?? '',
    },
    // トーク一覧（ハブ）用: 主催者のひとこととアイコン、自分のアイコン
    organizerComment: chat.organizerComment,
    organizerIconUrl: chat.organizerIconUrl,
    myIconUrl,
    myName,
    // 特設サイトは常にある（本家配信）。ハブの特設サイト入口用。
    siteEnabled: true,
  });
}
