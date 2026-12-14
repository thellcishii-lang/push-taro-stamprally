// app/api/events/[eventId]/gacha/draw/route.ts
// 参加者のガチャ抽選。本人のトークンが必須で、本人に紐づけて
// 記録する（1人1プロジェクトにつき1回。再抽選リクエストには既存の
// 結果を冪等に返す）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { enforceRateLimit } from '@/lib/rate-limit';
import { drawGacha } from '@/lib/event-gacha';
import { memberIdFromRequest } from '@/lib/event-member-auth';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const retryAfter = await enforceRateLimit(
    request,
    'event-gacha-draw',
    10,
    60 * 1000,
  );
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'レート制限を超えました' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  const { eventId } = await params;

  const auth = await memberIdFromRequest(request, eventId);
  if ('error' in auth) return auth.error;

  const result = await drawGacha(db, { eventId, memberId: auth.memberId });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json(
    { ok: true, gacha: result.view, alreadyDrawn: result.alreadyDrawn },
    { status: result.alreadyDrawn ? 200 : 201 },
  );
}
