// lib/stripe-reconcile.ts
// Stripe 支払いの突き合わせ（sync-on-read）。
//
// 背景: Stripe Connect の Webhook 宛先が正しく設定されていても、
// 配信されないことがある（初詣で実地発生: 接続アカウント上の実決済が
// 完了しているのに Webhook が1件も届かず、課金が未払いのまま残った）。
// Webhook だけに頼ると、主催者は「払われているのに未払い表示」から
// 抜け出せない。
//
// 形: 課金管理・広告管理（と AI編集の同じ読み取り）が一覧を返す前に、
// 未払いのまま発行済みセッション／サブスクリプションを持つ記録だけを
// Stripe へ問い合わせ、支払いが完了していれば Webhook とまったく同じ
// 適用経路（applyStripeWebhookEffect / applyAdWebhookEffect /
// applyApplicationWebhookEffect）で反映する。
// - 反映は Webhook イベントと同等の形を組み立てて既存経路へ渡すため、
//   支払い記録・掲載停止の復旧・クーポン可の連動・広告の掲載可否・
//   自己申込の実体化（ログイン情報メール）まで、Webhook が届いた
//   場合と一致する。
// - 冪等: 支払い済みの記録は対象にしない。突き合わせで先に記録した
//   支払いへ後着の Webhook が来ても、請求書IDの突合で二重記録に
//   ならない（lib/event-billing.ts / lib/event-ads.ts）。
// - 安全側: 1回の読み取りで問い合わせるのは上限件数まで。Stripe への
//   問い合わせが失敗した記録はログに残して飛ばし、読み取り自体は
//   失敗させない（Stripe に届かない間は従来どおり Webhook 待ち）。
// - 月額サブスクリプションが対象: セッション完了でサブスクリプション
//   を紐づけ、サブスクリプション状態と直近請求書の支払いを Webhook
//   相当の効果で反映する。
import type { Firestore } from 'firebase-admin/firestore';
import {
  applyStripeWebhookEffect,
  createStripeClient,
  effectFromStripeEvent,
  getStripeBillingSettings,
  type ShopBilling,
  type StripeWebhookEventLike,
} from './event-billing';
import {
  applyAdWebhookEffect,
  effectFromStripeEventForAd,
  type AdPlacement,
} from './event-ads';
import {
  applyApplicationWebhookEffect,
  type PendingApplication,
} from './event-apply';
import {
  createConnectClient,
  getConnectState,
  isConnectAvailable,
} from './stripe-connect';

/** 1回の読み取りで Stripe へ問い合わせる上限（課金・広告・申込それぞれ）。 */
export const RECONCILE_LIMIT = 20;

// ─── 純粋関数: 突き合わせ対象の選定 ───

/**
 * 店舗課金が突き合わせ対象か（純粋関数）。
 * 支払い済み（active）と解約済みは対象外（解約を蘇らせない）。
 * 発行済みセッション、または紐づけ済みサブスクリプションがあるもの
 * （セッションが消費済みでもサブスクリプション側で追える）。
 */
export function shopBillingNeedsReconcile(billing: ShopBilling): boolean {
  if (billing.status === 'active' || billing.status === 'canceled') {
    return false;
  }
  return (
    billing.checkoutSessionId !== null ||
    billing.stripeSubscriptionId !== null
  );
}

/**
 * 広告の契約記録が突き合わせ対象か（純粋関数）。
 * 契約中（active）と解約済みは対象外で、発行済みセッションまたは
 * 紐づけ済みサブスクリプションがあるものだけ。
 */
export function adPlacementNeedsReconcile(placement: AdPlacement): boolean {
  if (placement.status === 'active' || placement.status === 'canceled') {
    return false;
  }
  return (
    placement.checkoutSessionId !== null ||
    placement.stripeSubscriptionId !== null
  );
}

/**
 * 自己申込が突き合わせ対象か（純粋関数）。
 * 支払い待ちで、発行済みセッションがあるものだけ。
 */
export function applicationNeedsReconcile(app: PendingApplication): boolean {
  return app.status === 'pending' && app.checkoutSessionId !== null;
}

// ─── 依存（テストで差し替え可能） ───

/**
 * 突き合わせに使う Stripe 取得と適用処理。
 * 取得系は、決済経路（Connect／主催者自身のキー）が用意できない
 * 記録では null を返す（その記録は静かに飛ばす）。
 */
export interface StripeReconcileDeps {
  retrieveCheckoutSession(
    stripeAccountId: string | null,
    sessionId: string,
  ): Promise<Record<string, unknown> | null>;
  retrieveSubscription(
    stripeAccountId: string | null,
    subscriptionId: string,
  ): Promise<Record<string, unknown> | null>;
  retrieveInvoice(
    stripeAccountId: string | null,
    invoiceId: string,
  ): Promise<Record<string, unknown> | null>;
  applyShopBillingEvent(
    event: StripeWebhookEventLike,
  ): Promise<{ applied: boolean; duplicate: boolean }>;
  applyAdEvent(
    event: StripeWebhookEventLike,
  ): Promise<{ applied: boolean; duplicate: boolean }>;
  applyApplicationEvent(
    event: StripeWebhookEventLike,
  ): Promise<{ applied: boolean; duplicate: boolean }>;
  logError(message: string, error: unknown): void;
}

/** テストで差し替えられるよう、Stripe クライアントの使う部分だけを型で表す。 */
export interface ReconcileStripeClient {
  checkout: {
    sessions: {
      retrieve(
        id: string,
        params?: Record<string, unknown>,
        options?: { stripeAccount?: string },
      ): Promise<Record<string, unknown>>;
    };
  };
  subscriptions: {
    retrieve(
      id: string,
      params?: Record<string, unknown>,
      options?: { stripeAccount?: string },
    ): Promise<Record<string, unknown>>;
  };
  invoices: {
    retrieve(
      id: string,
      params?: Record<string, unknown>,
      options?: { stripeAccount?: string },
    ): Promise<Record<string, unknown>>;
  };
}

function createDefaultDeps(
  db: Firestore,
  contractId: string,
): StripeReconcileDeps {
  let ownClient: ReconcileStripeClient | null | undefined;
  let connectClient: ReconcileStripeClient | null = null;

  async function clientFor(
    stripeAccountId: string | null,
  ): Promise<{
    client: ReconcileStripeClient;
    stripeAccount?: string;
  } | null> {
    // Connect 経路で発行した記録は、発行時の接続アカウントで引く。
    if (stripeAccountId) {
      if (!isConnectAvailable()) return null;
      connectClient ??=
        createConnectClient() as unknown as ReconcileStripeClient;
      return { client: connectClient, stripeAccount: stripeAccountId };
    }
    // 従来経路: 主催者自身の保存キーで引く。
    if (ownClient === undefined) {
      const settings = await getStripeBillingSettings(db, contractId);
      ownClient = settings
        ? (createStripeClient(
            settings.secretKey,
          ) as unknown as ReconcileStripeClient)
        : null;
    }
    if (ownClient) return { client: ownClient };
    // 記録に経路が残っていない場合の予備: 接続済みならその接続
    // アカウントで引く。
    if (isConnectAvailable()) {
      const state = await getConnectState(db, contractId);
      if (state?.readyToProcessPayments) {
        connectClient ??=
          createConnectClient() as unknown as ReconcileStripeClient;
        return { client: connectClient, stripeAccount: state.accountId };
      }
    }
    return null;
  }

  async function retrieve(
    stripeAccountId: string | null,
    kind: 'session' | 'subscription' | 'invoice',
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const resolved = await clientFor(stripeAccountId);
    if (!resolved) return null;
    const options = resolved.stripeAccount
      ? { stripeAccount: resolved.stripeAccount }
      : undefined;
    if (kind === 'session') {
      return resolved.client.checkout.sessions.retrieve(id, {}, options);
    }
    if (kind === 'subscription') {
      return resolved.client.subscriptions.retrieve(id, {}, options);
    }
    return resolved.client.invoices.retrieve(id, {}, options);
  }

  return {
    retrieveCheckoutSession: (stripeAccountId, sessionId) =>
      retrieve(stripeAccountId, 'session', sessionId),
    retrieveSubscription: (stripeAccountId, subscriptionId) =>
      retrieve(stripeAccountId, 'subscription', subscriptionId),
    retrieveInvoice: (stripeAccountId, invoiceId) =>
      retrieve(stripeAccountId, 'invoice', invoiceId),
    applyShopBillingEvent: (event) =>
      applyStripeWebhookEffect(db, contractId, event),
    applyAdEvent: (event) => applyAdWebhookEffect(db, contractId, event),
    applyApplicationEvent: (event) =>
      applyApplicationWebhookEffect(db, event),
    logError: (message, error) => {
      console.error(`[stripe-reconcile] ${message}`, error);
    },
  };
}

// ─── 突き合わせ本体 ───

export interface ReconcileResult {
  /** Stripe へ問い合わせた（対象になった）件数 */
  checked: number;
  /** 支払い済み等へ状態が進んだ件数（呼び出し側の再読み込み判定用） */
  flipped: number;
}

function syntheticEvent(
  id: string,
  type: string,
  object: Record<string, unknown>,
): StripeWebhookEventLike {
  return {
    id,
    type,
    created: typeof object.created === 'number' ? object.created : undefined,
    data: { object },
  };
}

function sessionIdOf(
  session: Record<string, unknown>,
  fallback: string,
): string {
  return typeof session.id === 'string' && session.id ? session.id : fallback;
}

/** サブスクリプションの直近請求書が支払い済みなら、その請求書を返す。 */
async function latestPaidInvoice(
  stripeAccountId: string | null,
  subscription: Record<string, unknown>,
  deps: StripeReconcileDeps,
): Promise<Record<string, unknown> | null> {
  const latest = subscription.latest_invoice;
  if (typeof latest === 'string' && latest) {
    const invoice = await deps.retrieveInvoice(stripeAccountId, latest);
    return invoice?.status === 'paid' ? invoice : null;
  }
  if (typeof latest === 'object' && latest !== null) {
    const record = latest as Record<string, unknown>;
    if (record.status === 'paid' && typeof record.amount_paid === 'number') {
      return record;
    }
    if (typeof record.id === 'string' && record.id) {
      const invoice = await deps.retrieveInvoice(stripeAccountId, record.id);
      return invoice?.status === 'paid' ? invoice : null;
    }
  }
  return null;
}

/**
 * セッション完了→サブスクリプション紐づけ→状態・直近請求書の反映を
 * Webhook 相当のイベントで進める（店舗課金・広告で共通の骨格）。
 * 適用先は applyEvent（店舗課金／広告）で切り替える。
 * 状態が進んだら true。
 */
async function reconcileSubscriptionRecord(
  record: {
    stripeAccountId: string | null;
    checkoutSessionId: string | null;
    stripeSubscriptionId: string | null;
  },
  applyEvent: StripeReconcileDeps['applyShopBillingEvent'],
  subscriptionDiffers: (
    subscription: Record<string, unknown>,
  ) => boolean,
  deps: StripeReconcileDeps,
): Promise<boolean> {
  let changed = false;
  let subscriptionId = record.stripeSubscriptionId;

  if (record.checkoutSessionId) {
    const session = await deps.retrieveCheckoutSession(
      record.stripeAccountId,
      record.checkoutSessionId,
    );
    if (session && session.mode === 'subscription' && session.status === 'complete') {
      // サブスクリプションの紐づけ（支払い自体は請求書側で反映する）。
      const event = syntheticEvent(
        `reconcile:cs:${sessionIdOf(session, record.checkoutSessionId)}`,
        'checkout.session.completed',
        session,
      );
      const result = await applyEvent(event);
      if (result.applied) changed = true;
      if (typeof session.subscription === 'string' && session.subscription) {
        subscriptionId = session.subscription;
      }
    }
  }

  if (subscriptionId) {
    const subscription = await deps.retrieveSubscription(
      record.stripeAccountId,
      subscriptionId,
    );
    if (subscription) {
      if (subscriptionDiffers(subscription)) {
        const event = syntheticEvent(
          `reconcile:sub:${subscriptionId}`,
          'customer.subscription.updated',
          subscription,
        );
        const result = await applyEvent(event);
        if (result.applied) changed = true;
      }
      if (
        subscription.status === 'active' ||
        subscription.status === 'trialing'
      ) {
        const invoice = await latestPaidInvoice(
          record.stripeAccountId,
          subscription,
          deps,
        );
        if (invoice && typeof invoice.id === 'string' && invoice.id) {
          const event = syntheticEvent(
            `reconcile:invoice:${invoice.id}`,
            'invoice.paid',
            invoice,
          );
          const result = await applyEvent(event);
          if (result.applied) changed = true;
        }
      }
    }
  }

  return changed;
}

/**
 * 店舗課金一覧の突き合わせ。対象だけを上限件数まで Stripe へ
 * 問い合わせ、支払い済みなら Webhook と同じ経路で反映する。
 * 個別の失敗はログに残して続行し、例外は投げない。
 */
export async function reconcileShopBillings(
  db: Firestore,
  contractId: string,
  billings: ShopBilling[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  const candidates = billings
    .filter(shopBillingNeedsReconcile)
    .slice(0, RECONCILE_LIMIT);
  let flipped = 0;
  for (const billing of candidates) {
    try {
      const changed = await reconcileSubscriptionRecord(
        billing,
        deps.applyShopBillingEvent,
        (subscription) => {
          const effect = effectFromStripeEvent(
            syntheticEvent(
              `reconcile:sub:${billing.stripeSubscriptionId ?? ''}`,
              'customer.subscription.updated',
              subscription,
            ),
          );
          if (!effect) return false;
          if (effect.billingPatch.status !== billing.status) return true;
          return (
            (effect.billingPatch.currentPeriodEnd ?? null) !==
            billing.currentPeriodEnd
          );
        },
        deps,
      );
      if (changed) flipped += 1;
    } catch (error) {
      deps.logError(
        `shop billing reconcile failed for ${billing.exhibitorId}`,
        error,
      );
    }
  }
  return { checked: candidates.length, flipped };
}

/**
 * 広告の契約記録の突き合わせ。店舗課金と同じ骨格で、適用先は
 * applyAdWebhookEffect（支払い記録は kind 付きで共用コレクションへ）。
 * 個別の失敗はログに残して続行し、例外は投げない。
 */
export async function reconcileAdPlacements(
  db: Firestore,
  contractId: string,
  placements: AdPlacement[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  const candidates = placements
    .filter(adPlacementNeedsReconcile)
    .slice(0, RECONCILE_LIMIT);
  let flipped = 0;
  for (const placement of candidates) {
    try {
      const changed = await reconcileSubscriptionRecord(
        placement,
        deps.applyAdEvent,
        (subscription) => {
          const effect = effectFromStripeEventForAd(
            syntheticEvent(
              `reconcile:sub:${placement.stripeSubscriptionId ?? ''}`,
              'customer.subscription.updated',
              subscription,
            ),
          );
          if (!effect) return false;
          return effect.placementPatch.status !== placement.status;
        },
        deps,
      );
      if (changed) flipped += 1;
    } catch (error) {
      deps.logError(
        `ad placement reconcile failed for ${placement.exhibitorId}`,
        error,
      );
    }
  }
  return { checked: candidates.length, flipped };
}

/**
 * 自己申込の突き合わせ。発行済みセッションが完了していれば、
 * Webhook と同じ実体化（applyApplicationWebhookEffect）で反映する。
 * 実体化で作られる店舗課金・広告契約の支払い記録は、続く課金・広告の
 * 突き合わせ（または次の読み取り）でそろう。
 * 個別の失敗はログに残して続行し、例外は投げない。
 */
export async function reconcileApplications(
  db: Firestore,
  contractId: string,
  applications: PendingApplication[],
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  const candidates = applications
    .filter(applicationNeedsReconcile)
    .slice(0, RECONCILE_LIMIT);
  let flipped = 0;
  for (const app of candidates) {
    try {
      const session = await deps.retrieveCheckoutSession(
        app.stripeAccountId,
        app.checkoutSessionId!,
      );
      if (!session || session.status !== 'complete') continue;
      const event = syntheticEvent(
        `reconcile:cs:${sessionIdOf(session, app.checkoutSessionId!)}`,
        'checkout.session.completed',
        session,
      );
      const result = await deps.applyApplicationEvent(event);
      if (result.applied) flipped += 1;
    } catch (error) {
      deps.logError(`application reconcile failed for ${app.id}`, error);
    }
  }
  return { checked: candidates.length, flipped };
}

/**
 * 申込・課金・広告の突き合わせをまとめて行う（読み取り経路用）。
 * 申込の実体化で課金・広告の記録が生まれるため申込を先に行い、
 * 続けて課金・広告を突き合わせる。例外は投げない。
 */
export async function reconcileEventPayments(
  db: Firestore,
  contractId: string,
  input: {
    billings: ShopBilling[];
    placements: AdPlacement[];
    applications: PendingApplication[];
  },
  deps: StripeReconcileDeps = createDefaultDeps(db, contractId),
): Promise<ReconcileResult> {
  try {
    const applicationResult = await reconcileApplications(
      db,
      contractId,
      input.applications,
      deps,
    );
    const billingResult = await reconcileShopBillings(
      db,
      contractId,
      input.billings,
      deps,
    );
    const placementResult = await reconcileAdPlacements(
      db,
      contractId,
      input.placements,
      deps,
    );
    return {
      checked:
        applicationResult.checked +
        billingResult.checked +
        placementResult.checked,
      flipped:
        applicationResult.flipped +
        billingResult.flipped +
        placementResult.flipped,
    };
  } catch (error) {
    deps.logError('reconcile failed', error);
    return { checked: 0, flipped: 0 };
  }
}
