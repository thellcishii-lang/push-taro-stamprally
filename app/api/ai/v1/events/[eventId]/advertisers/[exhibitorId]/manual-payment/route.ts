// app/api/ai/v1/events/[eventId]/advertisers/[exhibitorId]/manual-payment/route.ts
// AI編集: 広告の手動入金確認（銀行振込・現金の記録）。
// お金に触れる操作のため、主催者の確認（confirmed: true）を必須にする。
// Stripe で支払い中の広告主には記録できない（二重計上防止）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  parseManualAdPaymentInput,
  recordManualAdPayment,
} from '@/lib/event-ads';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'advertiser') {
    return NextResponse.json(
      { error: 'その広告主は見つかりません。' },
      { status: 404 },
    );
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です。JSONで送ってください。' },
      { status: 400 },
    );
  }
  const parsed = parseManualAdPaymentInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const confirmed =
    typeof body === 'object' &&
    body !== null &&
    (body as Record<string, unknown>).confirmed === true;
  if (!confirmed) {
    return NextResponse.json(
      {
        error:
          '入金確認は主催者の確認が必要です。広告主・金額・入金日を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        summary: `広告主「${exhibitor.name}」の入金 ${parsed.value.amount.toLocaleString('ja-JP')}円（${parsed.value.paidDate}）を記録します`,
      },
      { status: 409 },
    );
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
  const summary = `広告の手動入金を記録しました（${exhibitor.name}：${parsed.value.amount.toLocaleString('ja-JP')}円・${parsed.value.paidDate}）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'update',
    target: `advertisers/${exhibitorId}/manual-payment`,
    summary,
  });
  return NextResponse.json({
    ok: true,
    paymentId: result.paymentId,
    placement: result.placement,
    summary,
  });
}
