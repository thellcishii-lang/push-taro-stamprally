// app/api/events/[eventId]/exhibitor-ai-keys/[keyId]/route.ts
// 参加店・協賛の自分専用AIキー: 自分のキーの失効。
// 連携URL（APIベースURL）も止めるため、トークンの暗号文も消す。
// 実行できるのは参加店セッションだけ。他店のキーは失効できない
// （lib 側でキーに記録された exhibitorId と本人を照合する）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventExhibitor } from '@/lib/event-auth';
import { revokeExhibitorAiKey } from '@/lib/exhibitor-ai-key';
import { invalidateAiConnectTokensForKey } from '@/lib/ai-connect-token';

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
  if (revoked) {
    try {
      await invalidateAiConnectTokensForKey(db, {
        eventId,
        kind: 'exhibitor',
        keyId,
      });
    } catch (error) {
      // 失効自体は済んでおり、開くときの失効チェックでも止まる。
      console.error(
        '[ai-connect] 失効時のトークン無効化に失敗しました:',
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
  if (!revoked) {
    return NextResponse.json(
      { error: 'キーが見つかりません' },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}
