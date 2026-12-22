// app/api/events/[eventId]/chat/exhibitor/threads/[threadId]/route.ts
// 参加店のスレッド操作: 取得（GET・既読化つき）、返信（POST・
// 参加者あてはプッシュ通知）、開閉（PATCH）。
// 自分が当事者のスレッド（客↔参加店／参加店↔主催者）だけを扱える。
import { NextResponse } from 'next/server';
import { getChatThread } from '@/lib/event-chat-store';
import {
  CHAT_MESSAGE_LIST_LIMIT,
  chatPushPreview,
  memberChatThreadUrl,
  normalizeChatMessageInput,
  notifyMemberOfChatReply,
  notifyOperatorOfChatMessage,
  organizerChatUrl,
} from '@/lib/event-chat';
import {
  appendChatMessage,
  listChatMessages,
  markThreadRead,
  setThreadStatus,
} from '@/lib/event-chat-store';
import { requireExhibitorSession } from '@/lib/exhibitor-session';

export const dynamic = 'force-dynamic';

async function ownThread(
  eventId: string,
  threadId: string,
  exhibitorId: string,
) {
  const thread = await getChatThread(eventId, threadId);
  if (!thread || thread.exhibitorId !== exhibitorId) return null;
  return thread;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const thread = await ownThread(eventId, threadId, session.exhibitor.id);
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
  if (thread.unreadForExhibitor > 0) {
    await markThreadRead(eventId, threadId, 'exhibitor');
  }
  return NextResponse.json({ thread, messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const thread = await ownThread(eventId, threadId, session.exhibitor.id);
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
    sender: 'exhibitor',
    text: input.text,
    imageUrl: input.imageUrl,
  });
  if (thread.memberId) {
    await notifyMemberOfChatReply(eventId, thread.memberId, {
      title: `${session.exhibitor.name}｜チャットに返信がありました`,
      body: chatPushPreview(input.text, input.imageUrl),
      url: memberChatThreadUrl(eventId, thread.id),
    });
  } else if (thread.pairType === 'exhibitor-organizer') {
    await notifyOperatorOfChatMessage(eventId, { kind: 'organizer' }, {
      title: `${session.exhibitor.name}｜チャットにメッセージが届きました`,
      body: chatPushPreview(input.text, input.imageUrl),
      url: organizerChatUrl(eventId),
    });
  }
  return NextResponse.json({ message });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const thread = await ownThread(eventId, threadId, session.exhibitor.id);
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
