// lib/event-billing-apply.test.ts
// 店舗課金の副作用まわり: Webhook 効果の反映（支払い記録・冪等・
// 突き合わせ後の後着 Webhook の二重記録防止）と、Stripe Connect
// 経路の Checkout 発行をフェイク Firestore とモック Stripe で検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

const mocks = vi.hoisted(() => ({
  getOrganizer: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  listEventsByOwner: vi.fn(),
  getEvent: vi.fn(),
  setShopBillingSuspended: vi.fn(),
  setShopDelistedAt: vi.fn(),
  setExhibitorCouponPaid: vi.fn(),
  sendEmail: vi.fn(),
  stripeCustomersCreate: vi.fn(),
  stripeSessionsCreate: vi.fn(),
  stripeSubscriptionsCancel: vi.fn(),
}));

vi.mock('./organizers', () => ({
  getOrganizer: mocks.getOrganizer,
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));

vi.mock('./event-store', () => ({
  listEventsByOwner: mocks.listEventsByOwner,
  getEvent: mocks.getEvent,
}));

vi.mock('./event-shop', () => ({
  setShopBillingSuspended: mocks.setShopBillingSuspended,
  setShopDelistedAt: mocks.setShopDelistedAt,
}));

vi.mock('./event-coupon', () => ({
  EVENT_EXHIBITORS_COLLECTION: 'exhibitors',
  setExhibitorCouponPaid: mocks.setExhibitorCouponPaid,
}));

vi.mock('./mailer', () => ({
  sendEmail: mocks.sendEmail,
}));

vi.mock('stripe', () => {
  class FakeStripe {
    customers = { create: mocks.stripeCustomersCreate };
    checkout = { sessions: { create: mocks.stripeSessionsCreate } };
    subscriptions = { cancel: mocks.stripeSubscriptionsCancel };
    webhooks = { constructEvent: vi.fn() };
    v2 = {
      core: {
        accounts: { create: vi.fn(), retrieve: vi.fn() },
        accountLinks: { create: vi.fn() },
        events: { retrieve: vi.fn() },
      },
    };
    parseEventNotification = vi.fn();
  }
  return { default: FakeStripe };
});

const { applyStripeWebhookEffect, getShopBilling, startShopBilling } =
  await import('./event-billing');
type StripeWebhookEventLike = import('./event-billing').StripeWebhookEventLike;

// ---- フェイク Firestore（参照チェーンつき） ----
interface DocEntry {
  data: Record<string, unknown>;
}

function createFakeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, DocEntry>(
    Object.entries(seed).map(([path, data]) => [path, { data: { ...data } }]),
  );

  function docRef(path: string): {
    id: string;
    path: string;
    get: () => Promise<{
      exists: boolean;
      id: string;
      data: () => Record<string, unknown> | undefined;
    }>;
    set: (
      data: Record<string, unknown>,
      opts?: { merge?: boolean },
    ) => Promise<void>;
    create: (data: Record<string, unknown>) => Promise<void>;
    collection: (name: string) => ReturnType<typeof collectionRef>;
  } {
    const id = path.split('/').pop() ?? path;
    return {
      id,
      path,
      get: async () => {
        const entry = store.get(path);
        return {
          exists: Boolean(entry),
          id,
          data: () => (entry ? { ...entry.data } : undefined),
        };
      },
      set: async (data, opts) => {
        const existing = store.get(path)?.data ?? {};
        store.set(path, {
          data: opts?.merge ? { ...existing, ...data } : { ...data },
        });
      },
      create: async (data) => {
        if (store.has(path)) {
          const error = new Error('already exists') as Error & {
            code?: number;
          };
          error.code = 6;
          throw error;
        }
        store.set(path, { data: { ...data } });
      },
      collection: (name: string) => collectionRef(`${path}/${name}`),
    };
  }

  function collectionRef(path: string): {
    doc: (id: string) => ReturnType<typeof docRef>;
    get: () => Promise<{
      docs: { id: string; data: () => Record<string, unknown> }[];
      empty: boolean;
    }>;
    where: (
      field: string,
      op: string,
      value: unknown,
    ) => {
      limit: (n: number) => {
        get: () => Promise<{
          docs: { id: string; data: () => Record<string, unknown> }[];
          empty: boolean;
        }>;
      };
      get: () => Promise<{
        docs: { id: string; data: () => Record<string, unknown> }[];
        empty: boolean;
      }>;
    };
    orderBy: () => {
      limit: (n: number) => {
        get: () => Promise<{
          docs: { id: string; data: () => Record<string, unknown> }[];
          empty: boolean;
        }>;
      };
    };
  } {
    const query = async (
      predicate: (data: Record<string, unknown>) => boolean = () => true,
      limitCount?: number,
    ) => {
      const prefix = `${path}/`;
      const docs: { id: string; data: () => Record<string, unknown> }[] = [];
      for (const [docPath, entry] of store) {
        if (!docPath.startsWith(prefix)) continue;
        const rest = docPath.slice(prefix.length);
        if (rest.includes('/')) continue;
        if (!predicate(entry.data)) continue;
        docs.push({ id: rest, data: () => ({ ...entry.data }) });
      }
      const sliced = limitCount ? docs.slice(0, limitCount) : docs;
      return { docs: sliced, empty: sliced.length === 0 };
    };
    return {
      doc: (id: string) => docRef(`${path}/${id}`),
      get: () => query(),
      where: (field, _op, value) => ({
        limit: (n: number) => ({
          get: () => query((data) => data[field] === value, n),
        }),
        get: () => query((data) => data[field] === value),
      }),
      orderBy: () => ({
        limit: (n: number) => ({ get: () => query(() => true, n) }),
      }),
    };
  }

  const db = {
    collection: (name: string) => collectionRef(name),
  };
  return { db: db as unknown as Firestore, store };
}

const EVENT_ID = 'event-1';
const CONTRACT_ID = 'contract-1';
const BILLING_PATH = `events/${EVENT_ID}/shopBillings/shop-1`;
const PAYMENTS_PREFIX = `events/${EVENT_ID}/billingPayments/`;

function billingSeed(
  overrides: Record<string, unknown> = {},
): Record<string, Record<string, unknown>> {
  return {
    [BILLING_PATH]: {
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      stripeAccountId: 'acct_1',
      monthlyAmount: 3000,
      status: 'none',
      currentPeriodEnd: null,
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
      checkoutSessionId: 'cs_1',
      canceledByAdmin: false,
      updatedAt: '2026-12-13T00:00:00.000Z',
      ...overrides,
    },
  };
}

function invoicePaidEvent(
  eventId: string,
  overrides: Record<string, unknown> = {},
): StripeWebhookEventLike {
  return {
    id: eventId,
    type: 'invoice.paid',
    created: 1_762_000_000,
    data: {
      object: {
        id: 'in_1',
        status: 'paid',
        amount_paid: 3000,
        customer: 'cus_1',
        subscription: 'sub_1',
        status_transitions: { paid_at: 1_762_000_100 },
        lines: { data: [{ period: { end: 1_765_000_000 } }] },
        metadata: { eventId: EVENT_ID, exhibitorId: 'shop-1' },
        ...overrides,
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  mocks.getOrganizer.mockResolvedValue({
    contractId: CONTRACT_ID,
    ownerUid: 'owner-1',
    email: 'organizer@example.com',
    billingOptionEnabled: true,
  });
  mocks.listEventsByOwner.mockResolvedValue([{ id: EVENT_ID }]);
  mocks.getEvent.mockResolvedValue({
    couponSettings: { mode: 'approval' },
  });
  mocks.setShopBillingSuspended.mockResolvedValue(undefined);
  mocks.setShopDelistedAt.mockResolvedValue(undefined);
  mocks.setExhibitorCouponPaid.mockResolvedValue(undefined);
  mocks.sendEmail.mockResolvedValue({ success: true });
});

describe('applyStripeWebhookEffect', () => {
  it('invoice.paid で支払い済みになり支払い記録が残る', async () => {
    const { db, store } = createFakeDb(billingSeed());
    const result = await applyStripeWebhookEffect(
      db,
      CONTRACT_ID,
      invoicePaidEvent('evt_1'),
    );
    expect(result).toEqual({ applied: true, duplicate: false });
    const billing = await getShopBilling(db, EVENT_ID, 'shop-1');
    expect(billing?.status).toBe('active');
    expect(store.get(`${PAYMENTS_PREFIX}evt_1`)?.data).toMatchObject({
      exhibitorId: 'shop-1',
      amount: 3000,
      status: 'paid',
      stripeInvoiceId: 'in_1',
    });
  });

  it('同じイベントの再送は重複として止まる', async () => {
    const { db } = createFakeDb(billingSeed());
    await applyStripeWebhookEffect(db, CONTRACT_ID, invoicePaidEvent('evt_1'));
    const again = await applyStripeWebhookEffect(
      db,
      CONTRACT_ID,
      invoicePaidEvent('evt_1'),
    );
    expect(again).toEqual({ applied: false, duplicate: true });
  });

  it('突き合わせで先に記録した支払いへの後着 Webhook（別イベントID）も重複として止まる', async () => {
    const { db, store } = createFakeDb({
      ...billingSeed({ status: 'active' }),
      [`${PAYMENTS_PREFIX}reconcile:invoice:in_1`]: {
        exhibitorId: 'shop-1',
        amount: 3000,
        status: 'paid',
        paidAt: '2026-12-13T00:00:00.000Z',
        occurredAt: '2026-12-13T00:00:00.000Z',
        stripeEventId: 'reconcile:invoice:in_1',
        stripeInvoiceId: 'in_1',
      },
    });
    const result = await applyStripeWebhookEffect(
      db,
      CONTRACT_ID,
      invoicePaidEvent('evt_late'),
    );
    expect(result).toEqual({ applied: false, duplicate: true });
    expect(store.has(`${PAYMENTS_PREFIX}evt_late`)).toBe(false);
  });

  it('同じ請求書でも失敗記録の後の支払い完了は通す', async () => {
    const { db, store } = createFakeDb({
      ...billingSeed({ status: 'past_due' }),
      [`${PAYMENTS_PREFIX}evt_failed`]: {
        exhibitorId: 'shop-1',
        amount: 3000,
        status: 'failed',
        paidAt: null,
        occurredAt: '2026-12-13T00:00:00.000Z',
        stripeEventId: 'evt_failed',
        stripeInvoiceId: 'in_1',
      },
    });
    const result = await applyStripeWebhookEffect(
      db,
      CONTRACT_ID,
      invoicePaidEvent('evt_paid'),
    );
    expect(result).toEqual({ applied: true, duplicate: false });
    expect(store.get(`${PAYMENTS_PREFIX}evt_paid`)?.data.status).toBe('paid');
  });
});

describe('startShopBilling（Connect 経路）', () => {
  it('接続済みなら接続アカウント上で Checkout を作り stripeAccountId を残す', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb({
      [`organizers/${CONTRACT_ID}/billing/connect`]: {
        accountId: 'acct_1',
        readyToProcessPayments: true,
        onboardingComplete: true,
        requirementsStatus: null,
        updatedAt: '2026-12-13T00:00:00.000Z',
      },
    });
    mocks.stripeCustomersCreate.mockResolvedValue({ id: 'cus_connect' });
    mocks.stripeSessionsCreate.mockResolvedValue({
      id: 'cs_connect',
      url: 'https://checkout.stripe.com/pay/cs_connect',
    });

    const result = await startShopBilling(db, {
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: 'shop-1',
      exhibitorName: 'カレー堂',
      monthlyAmount: 3000,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.checkoutUrl).toBe(
      'https://checkout.stripe.com/pay/cs_connect',
    );
    expect(result.billing.stripeAccountId).toBe('acct_1');
    expect(result.billing.stripeCustomerId).toBe('cus_connect');
    // 顧客作成・セッション作成とも接続アカウント指定で呼ばれる
    expect(mocks.stripeCustomersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'カレー堂' }),
      { stripeAccount: 'acct_1' },
    );
    const [sessionParams, sessionOptions] =
      mocks.stripeSessionsCreate.mock.calls[0];
    expect(sessionOptions).toEqual({ stripeAccount: 'acct_1' });
    expect(sessionParams.mode).toBe('subscription');
    expect(sessionParams.line_items[0].price_data.unit_amount).toBe(3000);
  });

  it('接続途中（決済不可）で従来設定も無ければ接続の続きを案内する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb({
      [`organizers/${CONTRACT_ID}/billing/connect`]: {
        accountId: 'acct_1',
        readyToProcessPayments: false,
        onboardingComplete: false,
        requirementsStatus: 'currently_due',
        updatedAt: '2026-12-13T00:00:00.000Z',
      },
    });
    const result = await startShopBilling(db, {
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: 'shop-1',
      exhibitorName: 'カレー堂',
      monthlyAmount: 3000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(400);
    expect(result.error).toContain('Stripeを接続する');
  });
});
