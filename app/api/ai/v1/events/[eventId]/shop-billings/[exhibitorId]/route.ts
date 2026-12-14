// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/route.ts
// AI編集: 参加店課金の発行（月額プランの支払いページ URL 発行）。
// 管理画面の発行とまったく同じ検証・ガードを通す: 主催者の Stripe
// （Connect 接続アカウント、または主催者自身のキー）で Checkout の
// URL を発行する。カード情報は Stripe のホスト型ページで扱い、
// このアプリには一切触れない。支払い自体は参加店がそのページで
// 行う（AI が支払うことはない）。
// 既にサブスクリプションがある参加店には再発行しない（409）。
// 発行はお金の操作のため、主催者の確認（confirmed: true）が
// 無ければ実行しない。発行した URL は課金レコードに保存され、
// 管理画面にも表示される。編集履歴の要約には URL を含めない。
// 課金オプションが無効な契約では 404 にして存在自体を隠す。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireAiEditKey } from '@/lib/event-auth';
import { getExhibitor } from '@/lib/event-coupon';
import {
  findEnabledBillingOrganizer,
  getShopBilling,
  parseMonthlyAmount,
  startShopBilling,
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }
  const amount = parseMonthlyAmount(body.monthlyAmount);
  if (!amount.ok) {
    return NextResponse.json({ error: amount.error }, { status: 400 });
  }

  const exhibitor = await getExhibitor(eventId, exhibitorId);
  // 店舗課金の対象は参加店（shop）だけ。協賛は広告の経路、スポットは
  // チェックポイント専用で課金対象ではないため、見つからない扱いにする。
  if (!exhibitor || exhibitor.kind !== 'shop') {
    return NextResponse.json(
      { error: '参加店が見つかりません' },
      { status: 404 },
    );
  }

  const existing = await getShopBilling(db, eventId, exhibitorId);
  if (existing?.stripeSubscriptionId && existing.status !== 'canceled') {
    return NextResponse.json(
      {
        error:
          'この店には既にサブスクリプションがあります。金額を変更する場合は解約してから再度お作りください',
      },
      { status: 409 },
    );
  }

  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          '参加店課金の発行はお金の操作のため、主催者の確認が必要です。参加店名と月額を主催者に提示して確認を取り、confirmed: true を付けて再送してください。',
        confirmationRequired: true,
        summary: `参加店「${exhibitor.name}」に月額 ${amount.value}円の課金を発行します`,
        pendingBilling: {
          exhibitorId,
          exhibitorName: exhibitor.name,
          monthlyAmount: amount.value,
        },
      },
      { status: 409 },
    );
  }

  try {
    const result = await startShopBilling(db, {
      contractId: organizer.contractId,
      eventId,
      exhibitorId,
      exhibitorName: exhibitor.name,
      monthlyAmount: amount.value,
    });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    const summary = `参加店課金を発行しました（「${exhibitor.name}」・月額 ${amount.value}円）`;
    await recordAiEditLog(db, eventId, {
      keyId: guard.keyId,
      keyLabel: guard.keyLabel,
      action: 'create',
      target: 'shop-billings',
      summary,
    });
    return NextResponse.json({
      ok: true,
      billing: result.billing,
      checkoutUrl: result.checkoutUrl,
      summary,
    });
  } catch {
    return NextResponse.json(
      { error: 'Stripeとの通信に失敗しました。時間をおいて再度お試しください' },
      { status: 502 },
    );
  }
}
