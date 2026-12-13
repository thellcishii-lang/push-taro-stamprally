// app/api/ai/v1/events/[eventId]/shop-billings/route.ts
// AI編集: 店舗課金の状態確認（読み取り専用）。参加店ごとの課金状態・
// 支払い記録・入金合計を、管理画面の一覧（GET
// /api/events/[eventId]/shop-billings）と同じ内容で返す。状態は
// ローカル記録（Webhook で蓄積した Firestore）が正で、管理画面と
// 同じく応答前に未払い分の Stripe 突き合わせを行う
// （lib/stripe-reconcile.ts）。あわせて Stripe Connect の接続状態も
// 読み取り専用で返す（接続自体は主催者の操作で、AI からは行わない）。
// 課金オプションが無効な契約では、管理画面と同じく 404 にして
// 機能の存在自体を隠す（契約の解決はイベントの所有者から行う）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { listExhibitors } from '@/lib/event-coupon';
import {
  findEnabledBillingOrganizer,
  listBillingPayments,
  listShopBillings,
  summarizePaymentsByMonth,
} from '@/lib/event-billing';
import { listAdPlacements } from '@/lib/event-ads';
import { listPendingApplications } from '@/lib/event-apply';
import {
  getConnectState,
  toConnectPublicState,
} from '@/lib/stripe-connect';
import { reconcileEventPayments } from '@/lib/stripe-reconcile';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireAiEditKey(request, eventId);
  if ('error' in guard) return guard.error;

  const organizer = await findEnabledBillingOrganizer(guard.event.ownerUid);
  if (!organizer) {
    return NextResponse.json({ error: '見つかりません' }, { status: 404 });
  }

  const loadAll = () =>
    Promise.all([
      listExhibitors(eventId),
      listShopBillings(db, eventId),
      listBillingPayments(db, eventId, 50),
      listBillingPayments(db, eventId, 1000),
      listAdPlacements(db, eventId),
      listPendingApplications(db, eventId),
    ]);
  let [exhibitors, billings, recentPayments, allPayments, placements, applications] =
    await loadAll();
  // Webhook が届かなかった支払いの突き合わせ（管理画面と同じ）。
  const reconciled = await reconcileEventPayments(db, organizer.contractId, {
    billings,
    placements,
    applications,
  });
  if (reconciled.flipped > 0) {
    [exhibitors, billings, recentPayments, allPayments, placements, applications] =
      await loadAll();
  }
  const summary = summarizePaymentsByMonth(allPayments, new Date());

  // Stripe Connect の接続状態（読み取り専用。接続自体は主催者の操作）。
  // 取得に失敗しても課金状態の応答自体は止めない。
  const connect = toConnectPublicState(
    await getConnectState(db, organizer.contractId).catch(() => null),
  );

  return NextResponse.json({
    stripeConnect: connect,
    exhibitors: exhibitors
      .filter((exhibitor) => exhibitor.kind !== 'advertiser')
      .map((exhibitor) => ({
        id: exhibitor.id,
        name: exhibitor.name,
      })),
    billings,
    payments: recentPayments,
    summary: {
      currentMonthKey: summary.currentMonthKey,
      currentMonthTotal: summary.currentMonthTotal,
      previousMonthKey: summary.previousMonthKey,
      previousMonthTotal: summary.previousMonthTotal,
    },
  });
}
