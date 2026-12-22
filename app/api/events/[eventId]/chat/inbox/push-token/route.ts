// app/api/events/[eventId]/chat/inbox/push-token/route.ts
// 主催者のチャット通知トークンの登録。管理画面のチャットで通知を
// 有効化した端末の FCM トークンを保持し、閉じている間の新着を
// プッシュで知らせるために使う。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { registerOperatorChatPushToken } from '@/lib/event-chat';

export const dynamic = 'force-dynamic';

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
  const fcmToken =
    typeof body.fcmToken === 'string' ? body.fcmToken.trim() : '';
  if (!fcmToken || fcmToken.includes('/')) {
    return NextResponse.json(
      { error: '有効な fcmToken が必要です' },
      { status: 400 },
    );
  }

  await registerOperatorChatPushToken(eventId, { kind: 'organizer' }, fcmToken);
  return NextResponse.json({ ok: true });
}
