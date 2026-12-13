// app/api/events/[eventId]/ads/[exhibitorId]/manual-payment/route.ts
// 広告の手動入金（銀行振込・現金など、Stripe を通らない入金）を
// 主催者が記録する。記録は集計・CSV に載り、広告の契約状態が
// 支払い済みになる（lib/event-ads.ts の recordManualAdPayment）。
// Stripe で支払い中の広告主には記録できない（二重計上防止）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { db } from '@/lib/firebase-admin';
import {
  parseManualAdPaymentInput,
  recordManualAdPayment,
} from '@/lib/event-ads';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const parsed = parseManualAdPaymentInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const result = await recordManualAdPayment(
    db,
    eventId,
    exhibitorId,
    parsed.value,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  }
  return NextResponse.json({
    ok: true,
    paymentId: result.paymentId,
    placement: result.placement,
  });
}
