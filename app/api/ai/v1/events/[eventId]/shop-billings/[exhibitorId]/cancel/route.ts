// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/cancel/route.ts
// AI編集: 参加店課金の解約。管理画面の解約とまったく同じ経路
// （cancelShopBilling）を通し、Stripe 側のサブスクリプションも
// 止める。解約はお金の操作のため、主催者の確認
// （confirmed: true）が無ければ実行しない。
// 課金オプションが無効な契約では 404 にして存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  cancelShopBilling,
  findEnabledBillingOrganizer,
  getShopBilling,
} from '@/lib/event-billing';
import { recordAiEditLog } from '@/lib/event-ai-edit';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string; exhibitorId: string }> },
) {
  const { eventId, exhibitorId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findEnabledBillingOrganizer(guard.event.ownerUid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor || exhibitor.kind !== 'shop') {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }
  const existing = await getShopBilling(db, eventId, exhibitorId);
  if (!existing || existing.status === 'canceled') {
    return NextResponse.json(
      { error: '解約できる課金がありません。' },
      { status: 409 },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // body は任意。確認が無ければ下で止める。
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          '参加店課金の解約はお金の操作のため、主催者の確認が必要です。参加店名と現在の課金状態を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        summary: `参加店「${exhibitor.name}」の課金（状態: ${existing.status}）を解約します`,
        pendingBilling: {
          exhibitorId,
          exhibitorName: exhibitor.name,
          status: existing.status,
        },
      },
      { status: 409 },
    );
  }

  const result = await cancelShopBilling(
    db,
    organizer.contractId,
    eventId,
    exhibitorId,
  );
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const summary = `参加店課金を解約しました（「${exhibitor.name}」）`;
  await recordAiEditLog(db, eventId, {
    keyId: guard.keyId,
    keyLabel: guard.keyLabel,
    action: 'delete',
    target: 'shop-billings',
    summary,
  });
  return NextResponse.json({ ok: true, billing: result.billing, summary });
}
