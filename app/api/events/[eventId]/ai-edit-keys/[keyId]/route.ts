// app/api/events/[eventId]/ai-edit-keys/[keyId]/route.ts
// AI編集キーの失効（主催者）。DELETE のみ。
// 失効したキーは AI側 API の認証を即座に通らなくなる。連携URL
// （APIベースURL）も止めるため、トークンの暗号文も消す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { revokeAiEditKey } from '@/lib/event-ai-edit';
import { invalidateAiConnectTokensForKey } from '@/lib/ai-connect-token';

export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; keyId: string }> },
) {
  const { eventId, keyId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const revoked = await revokeAiEditKey(db, eventId, keyId);
  if (revoked) {
    try {
      await invalidateAiConnectTokensForKey(db, {
        eventId,
        kind: 'organizer',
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
