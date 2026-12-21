// app/api/events/[eventId]/chat/threads/route.ts
// 参加者の問い合わせスレッド: 一覧（GET）と開始（POST）。
// POST は同じ相手の開いているスレッドがあればそれを返し、
// 無ければ作る（1相手1スレッドに寄せる）。
// 投稿できるのは登録済みの端末だけ（投稿と同じ作法）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { EVENT_SUBCOLLECTIONS } from '@/lib/event';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import { getExhibitor } from '@/lib/event-coupon';
import {
  normalizeChatName,
  shopChatAvailable,
} from '@/lib/event-chat';
import {
  findOrCreateThread,
  getExhibitorChatActive,
  isChatShopListed,
  listThreadsForMember,
} from '@/lib/event-chat-store';
import { recordMemberDisplayName } from '@/lib/member-display-name';

export const dynamic = 'force-dynamic';

async function requireRegisteredMember(
  eventId: string,
  memberId: string,
): Promise<NextResponse | null> {
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId)
    .get();
  if (snap.exists) return null;
  return NextResponse.json(
    { error: '参加登録が完了していません' },
    { status: 403 },
  );
}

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
  const threads = await listThreadsForMember(eventId, auth.memberId);
  return NextResponse.json({ threads });
}

export async function POST(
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
  if (!chat.enabled) {
    return NextResponse.json(
      { error: 'チャットは現在利用できません' },
      { status: 403 },
    );
  }
  if (event.status === 'ended' || event.finalizedAt) {
    return NextResponse.json(
      { error: 'プロジェクトは終了しました' },
      { status: 403 },
    );
  }
  const notRegistered = await requireRegisteredMember(eventId, auth.memberId);
  if (notRegistered) return notRegistered;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  let memberName: string;
  try {
    memberName = normalizeChatName(body.name);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  // 名前入力は正本へ書き戻し、友達一覧などへも反映させる
  await recordMemberDisplayName({
    eventId,
    memberId: auth.memberId,
    name: memberName,
  });

  const pairType = body.pairType;
  if (pairType === 'member-organizer') {
    if (!chat.inquiryEnabled) {
      return NextResponse.json(
        { error: '主催者への問い合わせチャットは現在利用できません' },
        { status: 403 },
      );
    }
    const thread = await findOrCreateThread(eventId, {
      pairType: 'member-organizer',
      memberId: auth.memberId,
      memberName,
      exhibitorId: null,
    });
    return NextResponse.json({ thread });
  }
  if (pairType === 'member-exhibitor') {
    const exhibitorId =
      typeof body.exhibitorId === 'string' ? body.exhibitorId : '';
    if (!exhibitorId) {
      return NextResponse.json(
        { error: '参加店を指定してください' },
        { status: 400 },
      );
    }
    const exhibitor = await getExhibitor(eventId, exhibitorId);
    if (!exhibitor) {
      return NextResponse.json(
        { error: '参加店が見つかりません' },
        { status: 404 },
      );
    }
    if (!(await isChatShopListed(eventId, exhibitorId))) {
      return NextResponse.json(
        { error: '参加店が見つかりません' },
        { status: 404 },
      );
    }
    const active = await getExhibitorChatActive(eventId, exhibitorId);
    if (!shopChatAvailable(chat, active)) {
      return NextResponse.json(
        { error: 'この参加店のチャットは現在利用できません' },
        { status: 403 },
      );
    }
    const thread = await findOrCreateThread(eventId, {
      pairType: 'member-exhibitor',
      memberId: auth.memberId,
      memberName,
      exhibitorId,
    });
    return NextResponse.json({ thread });
  }
  return NextResponse.json(
    { error: 'チャットの種類が不正です' },
    { status: 400 },
  );
}
