// app/api/billing/connect-webhook/thin/route.ts
// Stripe Connect の V2 要件変更 Webhook（thin イベント）受信口。
// 規制やカードネットワークの変更で接続アカウントに新しい要件が
// 追加されたり、カード決済の可否が変わったりしたときに通知が来る。
// 受け取ったら対象アカウントの状態を Stripe API から読み直して保存する
// （画面の状態表示と発行可否が追随する）。
// 署名は STRIPE_CONNECT_THIN_WEBHOOK_SECRET で検証する。未設定なら 400。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import {
  asConnectClient,
  connectAccountIdFromV2Event,
  createConnectClient,
  fetchConnectStatus,
  findContractIdByConnectAccount,
  isConnectAvailable,
  saveConnectState,
} from '@/lib/stripe-connect';

export const dynamic = 'force-dynamic';

const HANDLED_TYPES = new Set([
  'v2.core.account[requirements].updated',
  'v2.core.account[configuration.merchant].capability_status_updated',
  'v2.core.account[configuration.customer].capability_status_updated',
  'v2.core.account[configuration.recipient].capability_status_updated',
]);

export async function POST(request: Request) {
  const secret = process.env.STRIPE_CONNECT_THIN_WEBHOOK_SECRET;
  if (!isConnectAvailable() || !secret) {
    return NextResponse.json(
      { error: 'Stripe接続のthin Webhookが未設定です' },
      { status: 400 },
    );
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: '署名がありません' }, { status: 400 });
  }
  const rawBody = await request.text();

  try {
    const client = asConnectClient(createConnectClient());
    const notification = client.parseEventNotification(
      rawBody,
      signature,
      secret,
    );
    const event = await client.v2.core.events.retrieve(notification.id);

    if (!HANDLED_TYPES.has(event.type)) {
      return NextResponse.json({ received: true, handled: false });
    }
    const accountId = connectAccountIdFromV2Event(event);
    if (!accountId) {
      return NextResponse.json({ received: true, handled: false });
    }
    const contractId = await findContractIdByConnectAccount(db, accountId);
    if (!contractId) {
      return NextResponse.json({ received: true, handled: false });
    }
    const fetched = await fetchConnectStatus(client, accountId);
    await saveConnectState(db, contractId, fetched);
    return NextResponse.json({ received: true, handled: true });
  } catch (error) {
    console.error('[stripe-connect] thin webhook failed:', error);
    return NextResponse.json(
      { error: 'Webhook処理に失敗しました' },
      { status: 400 },
    );
  }
}
