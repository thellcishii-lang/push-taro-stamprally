// app/api/events/[eventId]/chat/exhibitor/route.ts
// 参加店のチャット受信箱サマリー（GET）と、参加店↔主催者チャットの
// 開始（POST）、有料モードでの自店チャットの有効化（PATCH）。
// 認可は参加店セッション（カスタムトークン）のクレームが正本
// （exhibitor-me と同じ作法）。
import { NextResponse } from 'next/server';
import { getEvent } from '@/lib/event-store';
import { requireExhibitorSession } from '@/lib/exhibitor-session';
import { shopChatAvailable, shopOpenChatAvailable } from '@/lib/event-chat';
import {
  findOrCreateThread,
  getChatProfileIconUrls,
  getExhibitorChatActive,
  listOpenChatMessages,
  listThreadsForExhibitor,
  setExhibitorChatActive,
} from '@/lib/event-chat-store';
import { resolveMemberDisplayNames } from '@/lib/member-display-name';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  const chat = event.chat;
  const exhibitorId = session.exhibitor.id;
  const [threads, chatActive] = await Promise.all([
    listThreadsForExhibitor(eventId, exhibitorId),
    getExhibitorChatActive(eventId, exhibitorId),
  ]);
  const openAvailable = shopOpenChatAvailable(chat, chatActive);
  // トーク一覧（ハブ）用: 自店オープンチャットの最新発言
  // （参加者側サマリーと同じ形で返す）
  const latestRoomMessage = openAvailable
    ? (await listOpenChatMessages(eventId, exhibitorId, { limit: 1 }))[0]
    : undefined;
  // 参加者のチャットアイコンをスレッド表示用にまとめて引く
  // お客さま（参加者）の表示名は正本で解決し、名前変更が反映されるようにする
  const memberDisplayNames = await resolveMemberDisplayNames(
    eventId,
    threads
      .map((thread) => thread.memberId)
      .filter((id): id is string => typeof id === 'string' && id !== ''),
  );
  const memberIconUrls = await getChatProfileIconUrls(
    eventId,
    threads
      .map((thread) => thread.memberId)
      .filter((id): id is string => typeof id === 'string' && id !== ''),
  );
  return NextResponse.json({
    chat: {
      enabled: chat.enabled,
      shopMode: chat.shopMode,
      shopChatPrice: chat.shopChatPrice,
      shopOpenEnabled: chat.shopOpenEnabled,
      organizerShopEnabled: chat.organizerShopEnabled,
    },
    exhibitor: {
      id: exhibitorId,
      name: session.exhibitor.name,
      chatComment: session.exhibitor.chatComment,
      chatIconUrl: session.exhibitor.chatIconUrl,
      chatActive,
    },
    organizerIconUrl: chat.organizerIconUrl,
    chatActive,
    inquiryAvailable: shopChatAvailable(chat, chatActive),
    openAvailable,
    roomAvailable: openAvailable,
    roomLastMessageText: latestRoomMessage?.text ?? '',
    roomLastMessageAt: latestRoomMessage?.createdAt ?? '',
    organizerComment: chat.organizerComment,
    // 特設サイトは常にある（本家配信）。ハブの特設サイト入口用。
    siteEnabled: true,
    threads: threads.map((thread) => ({
      id: thread.id,
      pairType: thread.pairType,
      memberName:
        (thread.memberId
          ? memberDisplayNames.get(thread.memberId)
          : undefined) || thread.memberName,
      memberIconUrl: thread.memberId
        ? (memberIconUrls.get(thread.memberId) ?? null)
        : null,
      status: thread.status,
      lastMessageText: thread.lastMessageText,
      lastSender: thread.lastSender,
      lastMessageAt: thread.lastMessageAt,
      unread: thread.unreadForExhibitor,
    })),
    totalUnread: threads.reduce((sum, t) => sum + t.unreadForExhibitor, 0),
  });
}

/** 参加店↔主催者チャットの開始（自分のスレッドを開く）。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  const chat = event.chat;
  if (!chat.enabled || !chat.organizerShopEnabled) {
    return NextResponse.json(
      { error: '主催者とのチャットは現在利用できません' },
      { status: 403 },
    );
  }
  const thread = await findOrCreateThread(eventId, {
    pairType: 'exhibitor-organizer',
    memberId: null,
    memberName: '',
    exhibitorId: session.exhibitor.id,
  });
  return NextResponse.json({ thread });
}

/**
 * 有料モードでの自店チャットの有効化／無効化。
 * 金額は主催者の設定（shopChatPrice）。支払いの記録は店舗課金の
 * 既存フロー（手動記録）に委ね、ここでは有効化フラグだけを持つ。
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const event = await getEvent(eventId);
  if (!event) {
    return NextResponse.json(
      { error: 'プロジェクトが見つかりません' },
      { status: 404 },
    );
  }
  if (event.chat.shopMode !== 'paid') {
    return NextResponse.json(
      { error: '有料モードのときだけ有効化できます' },
      { status: 400 },
    );
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  if (typeof body.active !== 'boolean') {
    return NextResponse.json(
      { error: '指定が不正です' },
      { status: 400 },
    );
  }
  const updated = await setExhibitorChatActive(
    eventId,
    session.exhibitor.id,
    body.active,
  );
  if (!updated) {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ chatActive: body.active });
}
