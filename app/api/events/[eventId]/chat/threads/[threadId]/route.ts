// app/api/events/[eventId]/chat/threads/[threadId]/route.ts
// 参加者本人のスレッド画面用: 発言の取得（GET・開いたら既読化）と
// 発言の投稿（POST）。他人のスレッドは存在自体を隠して 404 に倒す。
import { NextResponse } from 'next/server';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { getEvent } from '@/lib/event-store';
import {
  CHAT_MESSAGE_LIST_LIMIT,
  chatPushPreview,
  exhibitorChatUrl,
  normalizeChatMessageInput,
  notifyOperatorOfChatMessage,
  organizerChatUrl,
  shopChatAvailable,
} from '@/lib/event-chat';
import { getExhibitor } from '@/lib/event-coupon';
import {
  appendChatMessage,
  consumeChatPostQuota,
  getChatThread,
  getExhibitorChatActive,
  isChatShopListed,
  listChatMessages,
  markThreadRead,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;
  const thread = await getChatThread(eventId, threadId);
  if (!thread || thread.memberId !== auth.memberId) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }
  const messages = await listChatMessages(
    eventId,
    threadId,
    CHAT_MESSAGE_LIST_LIMIT,
  );
  if (thread.unreadForMember > 0) {
    await markThreadRead(eventId, threadId, 'member');
  }
  // 会話画面のヘッダー・相手名表示用に店舗名を付ける
  const exhibitor = thread.exhibitorId
    ? await getExhibitor(eventId, thread.exhibitorId)
    : null;
  // 相手のチャットアイコン（主催者はチャット設定、参加店は参加店情報）
  const event = await getEvent(eventId);
  return NextResponse.json({
    thread: {
      ...thread,
      exhibitorName: exhibitor?.name ?? null,
      exhibitorIconUrl: exhibitor?.chatIconUrl ?? null,
      organizerIconUrl: event?.chat.organizerIconUrl ?? null,
    },
    messages,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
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
  if (!chat.enabled || event.status === 'ended' || event.finalizedAt) {
    return NextResponse.json(
      { error: 'チャットは現在利用できません' },
      { status: 403 },
    );
  }
  const thread = await getChatThread(eventId, threadId);
  if (!thread || thread.memberId !== auth.memberId) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
    );
  }
  // 機能がオフに切り替わった後は新規発言を受けない
  if (thread.pairType === 'member-organizer' && !chat.inquiryEnabled) {
    return NextResponse.json(
      { error: '主催者への問い合わせチャットは現在利用できません' },
      { status: 403 },
    );
  }
  if (thread.pairType === 'member-exhibitor' && thread.exhibitorId) {
    const [active, listed] = await Promise.all([
      getExhibitorChatActive(eventId, thread.exhibitorId),
      isChatShopListed(eventId, thread.exhibitorId),
    ]);
    if (!listed || !shopChatAvailable(chat, active)) {
      return NextResponse.json(
        { error: 'この参加店のチャットは現在利用できません' },
        { status: 403 },
      );
    }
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
  let input;
  try {
    input = normalizeChatMessageInput(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  const quota = await consumeChatPostQuota(eventId, auth.memberId);
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: '投稿が続いています。少し待ってから送ってください。',
        retryAfterSeconds: quota.retryAfterSeconds,
      },
      { status: 429 },
    );
  }

  const message = await appendChatMessage(eventId, thread, {
    sender: 'member',
    text: input.text,
    imageUrl: input.imageUrl,
  });
  // 参加店・主催者が閉じていても気づけるようプッシュで知らせる
  const senderName = thread.memberName?.trim() || '参加者さま';
  const pushInput = {
    title: `${senderName}｜チャットにメッセージが届きました`,
    body: chatPushPreview(input.text, input.imageUrl),
  };
  if (thread.pairType === 'member-exhibitor' && thread.exhibitorId) {
    await notifyOperatorOfChatMessage(
      eventId,
      { kind: 'exhibitor', exhibitorId: thread.exhibitorId },
      { ...pushInput, url: exhibitorChatUrl(eventId) },
    );
  } else if (thread.pairType === 'member-organizer') {
    await notifyOperatorOfChatMessage(eventId, { kind: 'organizer' }, {
      ...pushInput,
      url: organizerChatUrl(eventId),
    });
  }
  return NextResponse.json({ message });
}
