// app/api/ai/v1/events/[eventId]/chat/threads/[threadId]/route.ts
// AI自動返信: スレッドの発言一覧（主催者の AI 用・読み取り専用）。
// 対象は 客↔主催者 のスレッドだけ。
import { NextResponse } from 'next/server';
import { requireAiEditKey } from '@/lib/event-auth';
import { CHAT_MESSAGE_LIST_LIMIT } from '@/lib/event-chat';
import {
  getChatThread,
  listChatMessages,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; threadId: string }> },
) {
  const { eventId, threadId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;
  const thread = await getChatThread(eventId, threadId);
  if (!thread || thread.pairType !== 'member-organizer') {
    return NextResponse.json(
      { error: 'スレッドが見つかりません。スレッドIDを確認してください。' },
      { status: 404 },
    );
  }
  const messages = await listChatMessages(
    eventId,
    threadId,
    CHAT_MESSAGE_LIST_LIMIT,
  );
  return NextResponse.json({
    thread: {
      id: thread.id,
      memberName: thread.memberName,
      status: thread.status,
      lastSender: thread.lastSender,
      lastMessageAt: thread.lastMessageAt,
    },
    messages,
  });
}
