// app/api/events/[eventId]/chat/exhibitor/room/route.ts
// 参加店本人のオープンチャットルーム管理: 自分のルームの発言一覧
// （GET・非表示も含む）と、発言の表示／非表示（POST）。
// 他の店のルームやサイト全体のルームは主催者だけが扱える。
import { NextResponse } from 'next/server';
import { requireExhibitorSession } from '@/lib/exhibitor-session';
import {
  listOpenChatMessages,
  setOpenChatMessageHidden,
} from '@/lib/event-chat-store';
import { parseOpenChatMessage } from '@/lib/event-chat';
import { db } from '@/lib/firebase-admin';
import { OPEN_CHAT_MESSAGES_COLLECTION } from '@/lib/event-chat';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;
  const messages = await listOpenChatMessages(eventId, session.exhibitor.id, {
    includeHidden: true,
    limit: 100,
  });
  return NextResponse.json({ roomId: session.exhibitor.id, messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const session = await requireExhibitorSession(request, eventId);
  if ('error' in session) return session.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const messageId = typeof body.messageId === 'string' ? body.messageId : '';
  if (!messageId || typeof body.hidden !== 'boolean') {
    return NextResponse.json(
      { error: '指定が不正です' },
      { status: 400 },
    );
  }
  // 自分のルームの発言だけを対象にする
  const snap = await db
    .collection('events')
    .doc(eventId)
    .collection(OPEN_CHAT_MESSAGES_COLLECTION)
    .doc(messageId)
    .get();
  const message = parseOpenChatMessage(snap.id, snap.data());
  if (!message || message.roomId !== session.exhibitor.id) {
    return NextResponse.json(
      { error: '発言が見つかりません' },
      { status: 404 },
    );
  }
  await setOpenChatMessageHidden(eventId, messageId, body.hidden);
  return NextResponse.json({ hidden: body.hidden });
}
