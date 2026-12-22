// app/api/events/[eventId]/chat/exhibitor/push-token/route.ts
// 参加店のチャット通知トークンの登録。チャット画面で通知を有効化
// した端末の FCM トークンを保持し、閉じている間の新着をプッシュ
// で知らせるために使う。
import { NextResponse } from 'next/server';
import { registerOperatorChatPushToken } from '@/lib/event-chat';
import { requireExhibitorSession } from '@/lib/exhibitor-session';

export const dynamic = 'force-dynamic';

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
  const fcmToken =
    typeof body.fcmToken === 'string' ? body.fcmToken.trim() : '';
  if (!fcmToken || fcmToken.includes('/')) {
    return NextResponse.json(
      { error: '有効な fcmToken が必要です' },
      { status: 400 },
    );
  }

  const registered = await registerOperatorChatPushToken(
    eventId,
    { kind: 'exhibitor', exhibitorId: session.exhibitor.id },
    fcmToken,
  );
  if (!registered) {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
