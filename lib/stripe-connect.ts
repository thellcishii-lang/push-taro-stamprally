// lib/stripe-connect.ts
// Stripe Connect（プラットフォーム側）での参加店課金。
//
// 形（石井さん決定 2026-12-12）:
// - 主催者は「Stripeを接続する」を押して、Stripe の画面で本人確認と
//   入金口座の登録をする（書類はこのシステムで受け取らない）。
// - 接続後は、課金管理で金額を入れて発行すると、その場で Stripe の
//   決済画面（Checkout）が自動で作られ、参加店が払えば決済完了になる。
//   Stripe 側に商品を1つずつ作る必要はない（金額だけの形）。
// - 決済は接続アカウント上の Direct Charge。決済画面やカード明細には
//   主催者（お店）の名前が出る。
// - アカウント（契約）ごとに接続し、それぞれがこの仕組みの上に乗る。
//
// 既存の「主催者自身の Stripe キー」経路はそのまま残す。Connect が
// 接続済みで決済可能な契約では Connect 経路を優先し、未接続の契約では
// 従来経路を使う。
//
// プラットフォームのキーは環境変数で持つ（主催者のキーとは別物）:
// - STRIPE_CONNECT_SECRET_KEY: プラットフォームのシークレットキー
// - STRIPE_CONNECT_WEBHOOK_SECRET: 接続アカウント向け通常 Webhook の署名
// - STRIPE_CONNECT_THIN_WEBHOOK_SECRET: V2 要件 thin イベントの署名
// - STRIPE_CONNECT_APPLICATION_FEE_PERCENT: 運営の取り分（%・任意）。
//   未設定・0 なら取り分なし（既定 0。率の決定は運営側の判断待ち）。
// キーが未設定の環境では Connect 機能は静かに無効になる（画面にも
// 出さない。従来経路だけが動く）。
import Stripe from 'stripe';
import type { Firestore } from 'firebase-admin/firestore';

export const CONNECT_ACCOUNTS_COLLECTION = 'stripeConnectAccounts';
const CONNECT_DOC_ID = 'connect';

/** 接続状態（Firestore に保存する形。値は API から読み直して更新する）。 */
export interface StripeConnectState {
  accountId: string;
  /** カード決済が有効で、決済を受け付けられるか */
  readyToProcessPayments: boolean;
  /** 期限付きの不足要件が無いか */
  onboardingComplete: boolean;
  requirementsStatus: string | null;
  updatedAt: string;
}

/** 画面・AI に返す接続状態（アカウントIDは含めない）。 */
export interface StripeConnectPublicState {
  /** プラットフォーム側のキーが設定済みで、機能が使える環境か */
  available: boolean;
  connected: boolean;
  readyToProcessPayments: boolean;
  onboardingComplete: boolean;
  requirementsStatus: string | null;
}

// ─── 環境変数 ───

export function connectSecretKey(): string | null {
  const key = process.env.STRIPE_CONNECT_SECRET_KEY;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

export function isConnectAvailable(): boolean {
  return connectSecretKey() !== null;
}

/**
 * 運営の取り分（%）。未設定・不正・負数は 0（取り分なし）。
 * 小数も可（例: 2.5）。上限は 100 未満に丸める。
 */
export function parseApplicationFeePercent(raw: unknown): number {
  const value = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, 99.99);
}

export function applicationFeePercent(): number {
  return parseApplicationFeePercent(
    process.env.STRIPE_CONNECT_APPLICATION_FEE_PERCENT,
  );
}

/** 金額（円）に対する取り分（円・切り捨て）。0 なら取り分なし。 */
export function applicationFeeAmount(amountYen: number, percent: number): number {
  if (percent <= 0 || amountYen <= 0) return 0;
  return Math.floor((amountYen * percent) / 100);
}

// ─── Stripe クライアント（プラットフォーム） ───

export function createConnectClient(secretKey?: string): Stripe {
  const key = secretKey ?? connectSecretKey();
  if (!key) {
    throw new Error('STRIPE_CONNECT_SECRET_KEY が設定されていません');
  }
  return new Stripe(key);
}

// ─── 純粋関数: アカウント状態の判定 ───

export interface ConnectAccountLike {
  configuration?: {
    merchant?: {
      capabilities?: {
        card_payments?: { status?: string | null } | null;
      } | null;
    } | null;
  } | null;
  requirements?: {
    summary?: {
      minimum_deadline?: { status?: string | null } | null;
    } | null;
  } | null;
}

/**
 * V2 アカウントの取得結果から接続状態を判定する（試作と同じ判定）。
 * - readyToProcessPayments: カード決済が active
 * - onboardingComplete: 期限付き不足要件（currently_due / past_due）が無い
 */
export function connectStatusFromAccount(account: ConnectAccountLike): {
  readyToProcessPayments: boolean;
  onboardingComplete: boolean;
  requirementsStatus: string | null;
} {
  const readyToProcessPayments =
    account?.configuration?.merchant?.capabilities?.card_payments?.status ===
    'active';
  const requirementsStatus =
    account?.requirements?.summary?.minimum_deadline?.status ?? null;
  const onboardingComplete =
    requirementsStatus !== 'currently_due' &&
    requirementsStatus !== 'past_due';
  return { readyToProcessPayments, onboardingComplete, requirementsStatus };
}

/** thin イベント本体から対象の接続アカウントIDを取り出す。 */
export function connectAccountIdFromV2Event(event: {
  related_object?: { id?: string | null; type?: string | null } | null;
  data?: { object?: { id?: string | null } | null } | null;
}): string | null {
  const relatedId = event?.related_object?.id;
  if (typeof relatedId === 'string' && relatedId.startsWith('acct_')) {
    return relatedId;
  }
  const objectId = event?.data?.object?.id;
  if (typeof objectId === 'string' && objectId.startsWith('acct_')) {
    return objectId;
  }
  return null;
}

// ─── Firestore: 接続状態と対応表 ───

function connectRef(db: Firestore, contractId: string) {
  return db
    .collection('organizers')
    .doc(contractId)
    .collection('billing')
    .doc(CONNECT_DOC_ID);
}

export async function getConnectState(
  db: Firestore,
  contractId: string,
): Promise<StripeConnectState | null> {
  const snap = await connectRef(db, contractId).get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  if (typeof data.accountId !== 'string' || !data.accountId) return null;
  return {
    accountId: data.accountId,
    readyToProcessPayments: data.readyToProcessPayments === true,
    onboardingComplete: data.onboardingComplete === true,
    requirementsStatus:
      typeof data.requirementsStatus === 'string'
        ? data.requirementsStatus
        : null,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
  };
}

export async function saveConnectState(
  db: Firestore,
  contractId: string,
  state: Omit<StripeConnectState, 'updatedAt'>,
): Promise<StripeConnectState> {
  const saved: StripeConnectState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  await connectRef(db, contractId).set(saved, { merge: true });
  // Webhook（thin・通常とも）から契約を引くための対応表。
  await db.collection(CONNECT_ACCOUNTS_COLLECTION).doc(state.accountId).set(
    { contractId, updatedAt: saved.updatedAt },
    { merge: true },
  );
  return saved;
}

export async function findContractIdByConnectAccount(
  db: Firestore,
  accountId: string,
): Promise<string | null> {
  const snap = await db
    .collection(CONNECT_ACCOUNTS_COLLECTION)
    .doc(accountId)
    .get();
  if (!snap.exists) return null;
  const contractId = snap.data()?.contractId;
  return typeof contractId === 'string' && contractId ? contractId : null;
}

export function toConnectPublicState(
  state: StripeConnectState | null,
): StripeConnectPublicState {
  return {
    available: isConnectAvailable(),
    connected: state !== null,
    readyToProcessPayments: state?.readyToProcessPayments === true,
    onboardingComplete: state?.onboardingComplete === true,
    requirementsStatus: state?.requirementsStatus ?? null,
  };
}

// ─── Stripe API 操作 ───

/** テストで差し替えられるよう、使う部分だけを型で表す。 */
export interface ConnectStripeClient {
  v2: {
    core: {
      accounts: {
        create(params: Record<string, unknown>): Promise<{ id: string }>;
        retrieve(
          id: string,
          params?: Record<string, unknown>,
        ): Promise<ConnectAccountLike>;
      };
      accountLinks: {
        create(params: Record<string, unknown>): Promise<{ url: string }>;
      };
      events: {
        retrieve(id: string): Promise<{
          id: string;
          type: string;
          related_object?: { id?: string | null; type?: string | null } | null;
          data?: { object?: { id?: string | null } | null } | null;
        }>;
      };
    };
  };
  customers: {
    create(
      params: Record<string, unknown>,
      options?: { stripeAccount?: string },
    ): Promise<{ id: string }>;
  };
  checkout: {
    sessions: {
      create(
        params: Record<string, unknown>,
        options?: { stripeAccount?: string },
      ): Promise<{ id: string; url: string | null }>;
    };
  };
  subscriptions: {
    cancel(
      id: string,
      options?: { stripeAccount?: string },
    ): Promise<unknown>;
  };
  webhooks: {
    constructEvent(
      payload: string,
      signature: string,
      secret: string,
    ): Stripe.Event;
  };
  parseEventNotification(
    payload: string,
    signature: string,
    secret: string,
  ): { id: string; type?: string };
}

export function asConnectClient(client: Stripe): ConnectStripeClient {
  return client as unknown as ConnectStripeClient;
}

/**
 * 接続アカウントを作る（V2）。
 * - トップレベルの type は使わない。
 * - 国は JP。dashboard は full（主催者が Stripe の画面をそのまま使える）。
 * - 手数料と損失は Stripe 側が引き受ける形（fees/losses_collector: stripe）。
 */
export async function createConnectedAccount(
  client: ConnectStripeClient,
  input: { displayName: string; contactEmail: string },
): Promise<string> {
  const account = await client.v2.core.accounts.create({
    display_name: input.displayName,
    contact_email: input.contactEmail,
    identity: { country: 'JP' },
    dashboard: 'full',
    defaults: {
      responsibilities: {
        fees_collector: 'stripe',
        losses_collector: 'stripe',
      },
    },
    configuration: {
      customer: {},
      merchant: {
        capabilities: {
          card_payments: { requested: true },
        },
      },
    },
  });
  return account.id;
}

/** オンボーディング（本人確認・入金口座）のリンクを作る。 */
export async function createOnboardingLink(
  client: ConnectStripeClient,
  input: { accountId: string; returnUrl: string; refreshUrl: string },
): Promise<string> {
  const link = await client.v2.core.accountLinks.create({
    account: input.accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        refresh_url: input.refreshUrl,
        return_url: input.returnUrl,
      },
    },
  });
  return link.url;
}

/** Stripe API から現在の接続状態を読み直す。 */
export async function fetchConnectStatus(
  client: ConnectStripeClient,
  accountId: string,
): Promise<Omit<StripeConnectState, 'updatedAt'>> {
  const account = await client.v2.core.accounts.retrieve(accountId, {
    include: ['configuration.merchant', 'requirements'],
  });
  return { accountId, ...connectStatusFromAccount(account) };
}

export interface ConnectCheckoutInput {
  accountId: string;
  /** 接続アカウント上の顧客ID。無ければ作る */
  customerId: string | null;
  customerName: string;
  amount: number;
  billingType: 'subscription' | 'one-time';
  productName: string;
  metadata: Record<string, string>;
  /**
   * サブスクリプション側の metadata。未指定は metadata と同じ。
   * 自己申込ではセッション側だけに申込用 kind を付け、契約側は
   * 店舗課金／広告の形にするため分ける。
   */
  subscriptionMetadata?: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  feePercent?: number;
}

/**
 * 金額だけの Checkout を接続アカウント上に作る（Direct Charge）。
 * 商品は Stripe に作らず、金額と名前をその場で指定する。
 * 取り分は一括払いでは application_fee_amount、月額では
 * application_fee_percent で付ける（0 のときは付けない）。
 */
export async function createConnectCheckout(
  client: ConnectStripeClient,
  input: ConnectCheckoutInput,
): Promise<{ sessionId: string; url: string; customerId: string }> {
  const stripeAccount = input.accountId;
  let customerId = input.customerId;
  if (!customerId) {
    const customer = await client.customers.create(
      { name: input.customerName, metadata: input.metadata },
      { stripeAccount },
    );
    customerId = customer.id;
  }
  const feePercent = input.feePercent ?? applicationFeePercent();
  const feeAmount = applicationFeeAmount(input.amount, feePercent);

  const session =
    input.billingType === 'subscription'
      ? await client.checkout.sessions.create(
          {
            mode: 'subscription',
            customer: customerId,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: 'jpy',
                  unit_amount: input.amount,
                  recurring: { interval: 'month' },
                  product_data: { name: input.productName },
                },
              },
            ],
            metadata: input.metadata,
            subscription_data: {
              metadata: input.subscriptionMetadata ?? input.metadata,
              ...(feePercent > 0
                ? { application_fee_percent: feePercent }
                : {}),
            },
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
          },
          { stripeAccount },
        )
      : await client.checkout.sessions.create(
          {
            mode: 'payment',
            customer: customerId,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: 'jpy',
                  unit_amount: input.amount,
                  product_data: { name: input.productName },
                },
              },
            ],
            metadata: input.metadata,
            payment_intent_data: {
              metadata: input.metadata,
              ...(feeAmount > 0
                ? { application_fee_amount: feeAmount }
                : {}),
            },
            success_url: input.successUrl,
            cancel_url: input.cancelUrl,
          },
          { stripeAccount },
        );
  if (!session.url) {
    throw new Error('支払いページの発行に失敗しました');
  }
  return { sessionId: session.id, url: session.url, customerId };
}

/** 接続アカウント上のサブスクリプションを解約する。 */
export async function cancelConnectSubscription(
  client: ConnectStripeClient,
  accountId: string,
  subscriptionId: string,
): Promise<void> {
  await client.subscriptions.cancel(subscriptionId, {
    stripeAccount: accountId,
  });
}
