// app/api/billing/connect-webhook/route.ts
// Stripe Connect の通常 Webhook 受信口（プラットフォーム共通の1本）。
// 接続アカウントで起きた決済イベントを受け取り、イベントの account
// （接続アカウントID）から契約を特定して、従来経路（主催者自身の
// Webhook）と同じ振り分けでローカル記録へ反映する:
// metadata.kind で店舗課金／広告／トップ掲載／店舗の単発課金／
// 自己申込へ分ける（app/api/billing/webhook/[contractId] と同じ）。
// 署名は STRIPE_CONNECT_WEBHOOK_SECRET で検証する。未設定なら 400。
// 契約が特定できないイベントは受け取りだけして 200 で返す
// （再送され続けても解決しないため）。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import {
  applyStripeWebhookEffect,
  type StripeWebhookEventLike,
} from '@/lib/event-billing';
import {
  applyTopPlacementWebhookEffect,
  stripeEventKind,
  TOP_PLACEMENT_KIND,
} from '@/lib/event-placement';
import {
  applyAdWebhookEffect,
  AD_PLACEMENT_KIND,
} from '@/lib/event-ads';
import {
  applyChargeWebhookEffect,
  isChargeKind,
} from '@/lib/event-charges';
import {
  applyApplicationWebhookEffect,
  isApplicationKind,
} from '@/lib/event-apply';
import {
  asConnectClient,
  createConnectClient,
  findContractIdByConnectAccount,
  isConnectAvailable,
} from '@/lib/stripe-connect';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
  if (!isConnectAvailable() || !webhookSecret) {
    return NextResponse.json(
      { error: 'Stripe接続のWebhookが未設定です' },
      { status: 400 },
    );
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: '署名がありません' }, { status: 400 });
  }
  const rawBody = await request.text();

  let event;
  try {
    event = asConnectClient(createConnectClient()).webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );
  } catch {
    return NextResponse.json({ error: '署名検証に失敗しました' }, { status: 400 });
  }

  // 接続アカウントのイベントには account（acct_...）が付く。
  // 無い場合は metadata の contractId で特定する。
  const accountId =
    typeof event.account === 'string' && event.account ? event.account : null;
  const object = (event.data?.object ?? {}) as unknown as Record<
    string,
    unknown
  >;
  const metadata =
    typeof object.metadata === 'object' && object.metadata !== null
      ? (object.metadata as Record<string, unknown>)
      : null;
  const metadataContractId =
    metadata && typeof metadata.contractId === 'string'
      ? metadata.contractId
      : null;

  const contractId =
    (accountId
      ? await findContractIdByConnectAccount(db, accountId)
      : null) ?? metadataContractId;
  if (!contractId) {
    return NextResponse.json({ received: true, applied: false });
  }

  const eventLike = event as unknown as StripeWebhookEventLike;
  const kind = stripeEventKind(eventLike);
  const result =
    kind === TOP_PLACEMENT_KIND
      ? await applyTopPlacementWebhookEffect(db, contractId, eventLike)
      : kind === AD_PLACEMENT_KIND
        ? await applyAdWebhookEffect(db, contractId, eventLike)
        : isChargeKind(kind)
          ? await applyChargeWebhookEffect(db, eventLike)
          : isApplicationKind(kind)
            ? await applyApplicationWebhookEffect(db, eventLike)
            : await applyStripeWebhookEffect(db, contractId, eventLike);
  return NextResponse.json({
    received: true,
    applied: result.applied,
    duplicate: result.duplicate,
  });
}
