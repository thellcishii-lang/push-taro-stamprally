// app/api/events/[eventId]/chat/inbox/route.ts
// 主催者のチャット受信箱（スレッド一覧）。対象は 客↔主催者 と
// 参加店↔主催者 の2ペア。未読数は主催者側カウンタで返す。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { getExhibitor, listExhibitors } from '@/lib/event-coupon';
import {
  findOrCreateThread,
  getChatProfileIconUrls,
  listThreadsForOrganizer,
} from '@/lib/event-chat-store';
import { resolveMemberDisplayNames } from '@/lib/member-display-name';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const [threads, exhibitors] = await Promise.all([
    listThreadsForOrganizer(eventId),
    listExhibitors(eventId),
  ]);
  const exhibitorNames = new Map(exhibitors.map((e) => [e.id, e.name]));
  const exhibitorIcons = new Map(
    exhibitors.map((e) => [e.id, e.chatIconUrl]),
  );
  // 参加者のチャットアイコンをスレッド表示用にまとめて引く
  // 参加者の表示名は正本で解決し、名前変更が反映されるようにする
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
    threads: threads.map((thread) => ({
      id: thread.id,
      pairType: thread.pairType,
      // 表示名が無い参加者を行ごとに区別するため、受信箱にも載せる
      // （端末認証の ID で、個人情報ではない）。
      memberId: thread.memberId,
      memberName:
        (thread.memberId
          ? memberDisplayNames.get(thread.memberId)
          : undefined) || thread.memberName,
      memberIconUrl: thread.memberId
        ? (memberIconUrls.get(thread.memberId) ?? null)
        : null,
      exhibitorId: thread.exhibitorId,
      exhibitorName: thread.exhibitorId
        ? (exhibitorNames.get(thread.exhibitorId) ?? '')
        : null,
      exhibitorIconUrl: thread.exhibitorId
        ? (exhibitorIcons.get(thread.exhibitorId) ?? null)
        : null,
      status: thread.status,
      lastMessageText: thread.lastMessageText,
      lastSender: thread.lastSender,
      lastMessageAt: thread.lastMessageAt,
      unread: thread.unreadForOrganizer,
    })),
  });
}

/** 参加店↔主催者チャットの開始（参加店を指定してスレッドを開く）。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const chat = guard.event.chat;
  if (!chat.enabled || !chat.organizerShopEnabled) {
    return NextResponse.json(
      { error: '参加店とのチャットは現在利用できません' },
      { status: 403 },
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
  const exhibitorId =
    typeof body.exhibitorId === 'string' ? body.exhibitorId : '';
  const exhibitor = exhibitorId
    ? await getExhibitor(eventId, exhibitorId)
    : null;
  if (!exhibitor || exhibitor.kind !== 'shop' || exhibitor.closedAt) {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }
  const thread = await findOrCreateThread(eventId, {
    pairType: 'exhibitor-organizer',
    memberId: null,
    memberName: '',
    exhibitorId,
  });
  return NextResponse.json({ thread });
}
