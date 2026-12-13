// app/api/events/[eventId]/exhibitor-ai-keys/[keyId]/route.ts
// 参加店・協賛の自分専用AIキー: 自分のキーの失効。
// 実行できるのは参加店セッションだけ。他店のキーは失効できない
// （lib 側でキーに記録された exhibitorId と本人を照合する）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventExhibitor } from '@/lib/event-auth';
import { revokeExhibitorAiKey } from '@/lib/exhibitor-ai-key';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; keyId: string }> },
) {
  const { eventId, keyId } = await params;
  const guard = await requireEventExhibitor(request, eventId);
  if ('error' in guard) return guard.error;
  const revoked = await revokeExhibitorAiKey(
    db,
    eventId,
    guard.exhibitor.id,
    keyId,
  );
  if (!revoked) {
    return NextResponse.json(
      { error: 'キーが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
