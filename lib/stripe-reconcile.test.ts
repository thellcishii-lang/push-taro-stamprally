// lib/stripe-reconcile.test.ts
// Stripe 支払いの突き合わせ（sync-on-read）:
// - セッション完了→サブスクリプション→請求書支払いの順で反映が進む
//   （Webhook と同じ適用経路へ合成イベントを渡す）
// - 未払いセッションはそのまま、支払い済み記録には触らない
// - Stripe への問い合わせ失敗は飲み込んで続行する
// - 広告の契約記録・自己申込も同じく反映へ進む
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { ShopBilling } from './event-billing';
import type { AdPlacement } from './event-ads';
import type { PendingApplication } from './event-apply';

const {
  RECONCILE_LIMIT,
  adPlacementNeedsReconcile,
  applicationNeedsReconcile,
  reconcileAdPlacements,
  reconcileApplications,
  reconcileEventPayments,
  reconcileShopBillings,
  shopBillingNeedsReconcile,
} = await import('./stripe-reconcile');
type StripeReconcileDeps = import('./stripe-reconcile').StripeReconcileDeps;

const db = {} as Firestore;
const CONTRACT_ID = 'contract-1';
const PERIOD_END_UNIX = 1_765_000_000;

function billing(overrides: Partial<ShopBilling> = {}): ShopBilling {
  return {
    exhibitorId: 'shop-1',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: null,
    stripeAccountId: 'acct_1',
    monthlyAmount: 3000,
    status: 'none',
    currentPeriodEnd: null,
    checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    checkoutSessionId: 'cs_1',
    canceledByAdmin: false,
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function placement(overrides: Partial<AdPlacement> = {}): AdPlacement {
  return {
    exhibitorId: 'shop-1',
    status: 'unpaid',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: null,
    stripeAccountId: 'acct_1',
    monthlyAmount: 10000,
    checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
    checkoutSessionId: 'cs_1',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function application(
  overrides: Partial<PendingApplication> = {},
): PendingApplication {
  return {
    id: 'app-1',
    type: 'shop',
    name: 'カレー堂',
    email: 'shop@example.com',
    address: null,
    lang: 'ja',
    status: 'pending',
    amount: 3000,
    plannedExhibitorId: 'shop-9',
    checkoutSessionId: 'cs_1',
    stripeCustomerId: 'cus_1',
    stripeAccountId: 'acct_1',
    exhibitorId: null,
    mailSent: false,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    completedAt: null,
    ...overrides,
  };
}

function completeSession(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'cs_1',
    mode: 'subscription',
    status: 'complete',
    payment_status: 'paid',
    subscription: 'sub_1',
    customer: 'cus_1',
    created: 1_762_000_000,
    metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
    ...overrides,
  };
}

function activeSubscription(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'sub_1',
    status: 'active',
    customer: 'cus_1',
    current_period_end: PERIOD_END_UNIX,
    latest_invoice: 'in_1',
    created: 1_762_000_000,
    metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
    ...overrides,
  };
}

function paidInvoice(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'in_1',
    status: 'paid',
    amount_paid: 3000,
    customer: 'cus_1',
    subscription: 'sub_1',
    created: 1_762_000_000,
    status_transitions: { paid_at: 1_762_000_100 },
    lines: { data: [{ period: { end: PERIOD_END_UNIX } }] },
    metadata: { eventId: 'event-1', exhibitorId: 'shop-1' },
    ...overrides,
  };
}

function createDeps(
  overrides: Partial<StripeReconcileDeps> = {},
): StripeReconcileDeps & {
  retrieveCheckoutSession: ReturnType<typeof vi.fn>;
  retrieveSubscription: ReturnType<typeof vi.fn>;
  retrieveInvoice: ReturnType<typeof vi.fn>;
  applyShopBillingEvent: ReturnType<typeof vi.fn>;
  applyAdEvent: ReturnType<typeof vi.fn>;
  applyApplicationEvent: ReturnType<typeof vi.fn>;
  logError: ReturnType<typeof vi.fn>;
} {
  return {
    retrieveCheckoutSession: vi.fn(async () => completeSession()),
    retrieveSubscription: vi.fn(async () => activeSubscription()),
    retrieveInvoice: vi.fn(async () => paidInvoice()),
    applyShopBillingEvent: vi.fn(async () => ({
      applied: true,
      duplicate: false,
    })),
    applyAdEvent: vi.fn(async () => ({ applied: true, duplicate: false })),
    applyApplicationEvent: vi.fn(async () => ({
      applied: true,
      duplicate: false,
    })),
    logError: vi.fn(),
    ...overrides,
  } as ReturnType<typeof createDeps>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('shopBillingNeedsReconcile', () => {
  it('未払いでセッション発行済みは対象', () => {
    expect(shopBillingNeedsReconcile(billing())).toBe(true);
  });

  it('セッションが無くてもサブスクリプション紐づけ済みなら対象', () => {
    expect(
      shopBillingNeedsReconcile(
        billing({
          checkoutSessionId: null,
          stripeSubscriptionId: 'sub_1',
          status: 'past_due',
        }),
      ),
    ).toBe(true);
  });

  it('支払い済み・解約済み・未発行は対象外', () => {
    expect(shopBillingNeedsReconcile(billing({ status: 'active' }))).toBe(
      false,
    );
    expect(shopBillingNeedsReconcile(billing({ status: 'canceled' }))).toBe(
      false,
    );
    expect(
      shopBillingNeedsReconcile(
        billing({ checkoutSessionId: null, stripeSubscriptionId: null }),
      ),
    ).toBe(false);
  });
});

describe('adPlacementNeedsReconcile / applicationNeedsReconcile', () => {
  it('広告: 未入金で発行済みは対象、契約中・解約済みは対象外', () => {
    expect(adPlacementNeedsReconcile(placement())).toBe(true);
    expect(adPlacementNeedsReconcile(placement({ status: 'active' }))).toBe(
      false,
    );
    expect(
      adPlacementNeedsReconcile(placement({ status: 'canceled' })),
    ).toBe(false);
  });

  it('申込: 支払い待ちでセッション発行済みだけが対象', () => {
    expect(applicationNeedsReconcile(application())).toBe(true);
    expect(
      applicationNeedsReconcile(application({ checkoutSessionId: null })),
    ).toBe(false);
    expect(applicationNeedsReconcile(application({ status: 'completed' }))).toBe(
      false,
    );
  });
});

describe('reconcileShopBillings', () => {
  it('セッション完了→サブスクリプション→請求書支払いの順で適用する', async () => {
    const deps = createDeps();
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [billing()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 1 });
    const types = deps.applyShopBillingEvent.mock.calls.map(
      (call) => (call[0] as { type: string }).type,
    );
    expect(types).toEqual([
      'checkout.session.completed',
      'customer.subscription.updated',
      'invoice.paid',
    ]);
    // 接続アカウントIDで照会する
    expect(deps.retrieveCheckoutSession).toHaveBeenCalledWith('acct_1', 'cs_1');
    expect(deps.retrieveSubscription).toHaveBeenCalledWith('acct_1', 'sub_1');
    expect(deps.retrieveInvoice).toHaveBeenCalledWith('acct_1', 'in_1');
  });

  it('未完了セッションでは何も適用しない', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        completeSession({ status: 'open', payment_status: 'unpaid' }),
      ),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [billing()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 0 });
    expect(deps.applyShopBillingEvent).not.toHaveBeenCalled();
  });

  it('状態が既に一致するサブスクリプションは書き直さない', async () => {
    const deps = createDeps({
      retrieveSubscription: vi.fn(async () =>
        activeSubscription({ latest_invoice: null }),
      ),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [
        billing({
          status: 'active',
          stripeSubscriptionId: 'sub_1',
          checkoutSessionId: null,
          currentPeriodEnd: new Date(PERIOD_END_UNIX * 1000).toISOString(),
        }),
      ],
      deps,
    );
    // active はそもそも対象外
    expect(result.checked).toBe(0);
    expect(deps.applyShopBillingEvent).not.toHaveBeenCalled();
  });

  it('Stripe への問い合わせ失敗は飲み込んで続行する', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () => {
        throw new Error('stripe down');
      }),
    });
    const result = await reconcileShopBillings(
      db,
      CONTRACT_ID,
      [billing(), billing({ exhibitorId: 'shop-2' })],
      deps,
    );
    expect(result).toEqual({ checked: 2, flipped: 0 });
    expect(deps.logError).toHaveBeenCalledTimes(2);
  });

  it('上限件数までしか問い合わせない', async () => {
    const deps = createDeps();
    const many = Array.from({ length: RECONCILE_LIMIT + 5 }, (_, i) =>
      billing({ exhibitorId: `shop-${i}` }),
    );
    const result = await reconcileShopBillings(db, CONTRACT_ID, many, deps);
    expect(result.checked).toBe(RECONCILE_LIMIT);
  });
});

describe('reconcileAdPlacements', () => {
  it('広告の契約もセッション→サブスクリプション→請求書の順で進む', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        completeSession({
          metadata: {
            kind: 'ad-placement',
            eventId: 'event-1',
            exhibitorId: 'shop-1',
          },
        }),
      ),
      retrieveSubscription: vi.fn(async () =>
        activeSubscription({
          metadata: {
            kind: 'ad-placement',
            eventId: 'event-1',
            exhibitorId: 'shop-1',
          },
        }),
      ),
      retrieveInvoice: vi.fn(async () =>
        paidInvoice({
          metadata: {
            kind: 'ad-placement',
            eventId: 'event-1',
            exhibitorId: 'shop-1',
          },
        }),
      ),
    });
    const result = await reconcileAdPlacements(
      db,
      CONTRACT_ID,
      [placement()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 1 });
    const types = deps.applyAdEvent.mock.calls.map(
      (call) => (call[0] as { type: string }).type,
    );
    expect(types).toEqual([
      'checkout.session.completed',
      'customer.subscription.updated',
      'invoice.paid',
    ]);
  });
});

describe('reconcileApplications', () => {
  it('完了セッションで申込の実体化へ進む', async () => {
    const deps = createDeps();
    const result = await reconcileApplications(
      db,
      CONTRACT_ID,
      [application()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 1 });
    expect(deps.applyApplicationEvent).toHaveBeenCalledTimes(1);
    const event = deps.applyApplicationEvent.mock.calls[0][0] as {
      type: string;
    };
    expect(event.type).toBe('checkout.session.completed');
  });

  it('未完了セッションでは実体化しない', async () => {
    const deps = createDeps({
      retrieveCheckoutSession: vi.fn(async () =>
        completeSession({ status: 'open' }),
      ),
    });
    const result = await reconcileApplications(
      db,
      CONTRACT_ID,
      [application()],
      deps,
    );
    expect(result).toEqual({ checked: 1, flipped: 0 });
    expect(deps.applyApplicationEvent).not.toHaveBeenCalled();
  });
});

describe('reconcileEventPayments', () => {
  it('申込→課金→広告の順でまとめて突き合わせる', async () => {
    const deps = createDeps();
    const result = await reconcileEventPayments(
      db,
      CONTRACT_ID,
      {
        billings: [billing()],
        placements: [placement()],
        applications: [application()],
      },
      deps,
    );
    expect(result.checked).toBe(3);
    expect(result.flipped).toBe(3);
  });
});
