// app/api/events/[eventId]/chat/moderation/route.ts
// 主催者のオープンチャット・モデレーション。
// GET ?roomId= : そのルームの発言一覧（非表示も含む）。
// POST { messageId, hidden }: 発言の表示／非表示の切り替え。
// roomId は 'site'（サイト全体）か参加店 ID（その店のルーム）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { SITE_OPEN_ROOM_ID } from '@/lib/event-chat';
import {
  listOpenChatMessages,
  setOpenChatMessageHidden,
} from '@/lib/event-chat-store';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  const roomId =
    new URL(request.url).searchParams.get('roomId') ?? SITE_OPEN_ROOM_ID;
  const messages = await listOpenChatMessages(eventId, roomId, {
    includeHidden: true,
    limit: 100,
  });
  return NextResponse.json({ roomId, messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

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
  const updated = await setOpenChatMessageHidden(
    eventId,
    messageId,
    body.hidden,
  );
  if (!updated) {
    return NextResponse.json(
      { error: '発言が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ hidden: body.hidden });
}
