// app/api/events/[eventId]/chat/inbox/[threadId]/route.ts
// 主催者のスレッド操作: 取得（GET・既読化つき）、返信（POST・
// 参加者あてはプッシュ通知）、開閉（PATCH）。
// 対象は主催者が当事者のペア（member-organizer / exhibitor-organizer）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import {
  CHAT_MESSAGE_LIST_LIMIT,
  chatPushPreview,
  exhibitorChatUrl,
  memberChatThreadUrl,
  normalizeChatMessageInput,
  notifyMemberOfChatReply,
  notifyOperatorOfChatMessage,
} from '@/lib/event-chat';
import {
  appendChatMessage,
  getChatThread,
  listChatMessages,
  markThreadRead,
  setThreadStatus,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

async function organizerThread(
  eventId: string,
  threadId: string,
) {
  const thread = await getChatThread(eventId, threadId);
  if (
    !thread ||
    (thread.pairType !== 'member-organizer' &&
      thread.pairType !== 'exhibitor-organizer')
  ) {
    return null;
  }
  return thread;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const thread = await organizerThread(eventId, threadId);
  if (!thread) {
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
  if (thread.unreadForOrganizer > 0) {
    await markThreadRead(eventId, threadId, 'organizer');
  }
  return NextResponse.json({ thread, messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const thread = await organizerThread(eventId, threadId);
  if (!thread) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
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
  let input;
  try {
    input = normalizeChatMessageInput(body);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '入力が不正です' },
      { status: 400 },
    );
  }

  const message = await appendChatMessage(eventId, thread, {
    sender: 'organizer',
    text: input.text,
    imageUrl: input.imageUrl,
  });
  if (thread.memberId) {
    await notifyMemberOfChatReply(eventId, thread.memberId, {
      title: `${guard.event.name}｜チャットに返信がありました`,
      body: chatPushPreview(input.text, input.imageUrl),
      url: memberChatThreadUrl(eventId, thread.id),
    });
  } else if (
    thread.pairType === 'exhibitor-organizer' &&
    thread.exhibitorId
  ) {
    await notifyOperatorOfChatMessage(
      eventId,
      { kind: 'exhibitor', exhibitorId: thread.exhibitorId },
      {
        title: `${guard.event.name}｜チャットにメッセージが届きました`,
        body: chatPushPreview(input.text, input.imageUrl),
        url: exhibitorChatUrl(eventId),
      },
    );
  }
  return NextResponse.json({ message });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const thread = await organizerThread(eventId, threadId);
  if (!thread) {
    return NextResponse.json(
      { error: 'スレッドが見つかりません' },
      { status: 404 },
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
  if (body.status !== 'open' && body.status !== 'closed') {
    return NextResponse.json(
      { error: '状態の指定が不正です' },
      { status: 400 },
    );
  }
  await setThreadStatus(eventId, threadId, body.status);
  return NextResponse.json({ status: body.status });
}
