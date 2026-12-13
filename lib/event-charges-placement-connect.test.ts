// lib/event-charges-placement-connect.test.ts
// 単発課金（クーポン発行・プッシュ申請）とトップ掲載の Stripe Connect
// 経路をフェイク Firestore とモック Stripe で検証する。
// - 接続済みで決済可能な契約では、接続アカウント上の Direct Charge で
//   発行され、解約も接続アカウント上で行われる。
// - 接続途中（決済不可）で従来設定も無い場合は、接続の続きを案内する。
// - 照会検証は Connect 経路で発行されたセッションを接続アカウント上で引く。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

const mocks = vi.hoisted(() => ({
  getOrganizer: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  listEventsByOwner: vi.fn(),
  getEvent: vi.fn(),
  setShopBillingSuspended: vi.fn(),
  setShopDelistedAt: vi.fn(),
  setShopTopFeatured: vi.fn(),
  setExhibitorCouponPaid: vi.fn(),
  getCoupon: vi.fn(),
  activatePaidCoupon: vi.fn(),
  getPushRequest: vi.fn(),
  markPushRequestPaid: vi.fn(),
  sendEmail: vi.fn(),
  stripeCustomersCreate: vi.fn(),
  stripeSessionsCreate: vi.fn(),
  stripeSessionsRetrieve: vi.fn(),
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
  setShopTopFeatured: mocks.setShopTopFeatured,
  isShopPubliclyListed: () => true,
  parseShopProfile: () => null,
}));

vi.mock('./event-coupon', () => ({
  EVENT_COUPONS_COLLECTION: 'coupons',
  EVENT_EXHIBITORS_COLLECTION: 'exhibitors',
  setExhibitorCouponPaid: mocks.setExhibitorCouponPaid,
  getCoupon: mocks.getCoupon,
  activatePaidCoupon: mocks.activatePaidCoupon,
}));

vi.mock('./event-push-request', () => ({
  getPushRequest: mocks.getPushRequest,
  markPushRequestPaid: mocks.markPushRequestPaid,
}));

vi.mock('./mailer', () => ({
  sendEmail: mocks.sendEmail,
}));

vi.mock('stripe', () => {
  class FakeStripe {
    customers = { create: mocks.stripeCustomersCreate };
    checkout = {
      sessions: {
        create: mocks.stripeSessionsCreate,
        retrieve: mocks.stripeSessionsRetrieve,
      },
    };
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

const { startOneTimeCharge, verifyAndApplyCharge, COUPON_ISSUE_KIND } =
  await import('./event-charges');
const { startTopPlacement, cancelTopPlacement, getTopPlacement } =
  await import('./event-placement');

// ---- フェイク Firestore（参照チェーンつき） ----
function createFakeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>(
    Object.entries(seed).map(([path, data]) => [path, { ...data }]),
  );

  function docRef(path: string): {
    id: string;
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
    update: (data: Record<string, unknown>) => Promise<void>;
    collection: (name: string) => ReturnType<typeof collectionRef>;
  } {
    const id = path.split('/').pop() ?? path;
    return {
      id,
      get: async () => {
        const data = store.get(path);
        return {
          exists: Boolean(data),
          id,
          data: () => (data ? { ...data } : undefined),
        };
      },
      set: async (data, opts) => {
        const existing = store.get(path) ?? {};
        store.set(path, opts?.merge ? { ...existing, ...data } : { ...data });
      },
      create: async (data) => {
        if (store.has(path)) {
          const error = new Error('already exists') as Error & {
            code?: number;
          };
          error.code = 6;
          throw error;
        }
        store.set(path, { ...data });
      },
      update: async (data) => {
        store.set(path, { ...(store.get(path) ?? {}), ...data });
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
  } {
    return {
      doc: (id: string) => docRef(`${path}/${id}`),
      get: async () => {
        const prefix = `${path}/`;
        const docs = [...store.entries()]
          .filter(
            ([p]) =>
              p.startsWith(prefix) && !p.slice(prefix.length).includes('/'),
          )
          .map(([p, data]) => ({
            id: p.slice(prefix.length),
            data: () => ({ ...data }),
          }));
        return { docs, empty: docs.length === 0 };
      },
    };
  }

  return {
    db: {
      collection: (name: string) => collectionRef(name),
    } as unknown as Firestore,
    store,
  };
}

const CONTRACT_ID = 'contract-1';
const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'shop-1';
const ACCOUNT_ID = 'acct_connect1';

function connectSeed(ready: boolean) {
  return {
    [`organizers/${CONTRACT_ID}/billing/connect`]: {
      accountId: ACCOUNT_ID,
      readyToProcessPayments: ready,
      onboardingComplete: ready,
      requirementsStatus: ready ? null : 'currently_due',
      updatedAt: '2026-12-13T00:00:00.000Z',
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  mocks.stripeCustomersCreate.mockResolvedValue({ id: 'cus_connect' });
  mocks.stripeSessionsCreate.mockResolvedValue({
    id: 'cs_connect',
    url: 'https://checkout.stripe.com/pay/cs_connect',
  });
  mocks.stripeSubscriptionsCancel.mockResolvedValue({});
});

describe('startOneTimeCharge（Connect経路）', () => {
  it('接続済み契約では接続アカウント上の都度払いCheckoutを発行する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb(connectSeed(true));

    const result = await startOneTimeCharge(db, {
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
      exhibitorName: '店A',
      kind: COUPON_ISSUE_KIND,
      targetId: 'coupon-1',
      amount: 500,
    });

    expect(result).toEqual({
      ok: true,
      sessionId: 'cs_connect',
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_connect',
    });
    // 顧客とセッションは接続アカウント上で作る
    expect(mocks.stripeCustomersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: '店A' }),
      { stripeAccount: ACCOUNT_ID },
    );
    const [params, options] = mocks.stripeSessionsCreate.mock.calls[0];
    expect(options).toEqual({ stripeAccount: ACCOUNT_ID });
    expect(params.mode).toBe('payment');
    expect(params.metadata).toMatchObject({
      kind: 'coupon-issue',
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
      targetId: 'coupon-1',
    });
    // 取り分は既定 0 なので付けない
    expect(params.payment_intent_data).not.toHaveProperty(
      'application_fee_amount',
    );
  });

  it('接続途中（決済不可）で従来設定も無い場合は接続の続きを案内する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb(connectSeed(false));

    const result = await startOneTimeCharge(db, {
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
      kind: COUPON_ISSUE_KIND,
      targetId: 'coupon-1',
      amount: 500,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.error).toContain('Stripeを接続する');
    }
    expect(mocks.stripeSessionsCreate).not.toHaveBeenCalled();
  });
});

describe('verifyAndApplyCharge（Connect経路）', () => {
  it('Connect発行のセッションを接続アカウント上で照会して反映する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb(connectSeed(true));
    mocks.stripeSessionsRetrieve.mockResolvedValue({
      id: 'cs_connect',
      mode: 'payment',
      payment_status: 'paid',
      amount_total: 500,
      metadata: {
        kind: 'coupon-issue',
        contractId: CONTRACT_ID,
        eventId: EVENT_ID,
        exhibitorId: EXHIBITOR_ID,
        targetId: 'coupon-1',
      },
    });
    mocks.getCoupon
      .mockResolvedValueOnce({
        id: 'coupon-1',
        exhibitorId: EXHIBITOR_ID,
        feeAmount: 500,
        paymentPending: true,
        approvalStatus: 'approved',
      })
      .mockResolvedValue({
        id: 'coupon-1',
        exhibitorId: EXHIBITOR_ID,
        feeAmount: 500,
        paymentPending: false,
        approvalStatus: 'approved',
      });
    mocks.activatePaidCoupon.mockResolvedValue(true);

    const result = await verifyAndApplyCharge(db, {
      contractId: CONTRACT_ID,
      sessionId: 'cs_connect',
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
    });

    expect(mocks.stripeSessionsRetrieve).toHaveBeenCalledWith(
      'cs_connect',
      {},
      { stripeAccount: ACCOUNT_ID },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.applied).toBe(true);
    expect(mocks.activatePaidCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
    );
  });
});

describe('startTopPlacement / cancelTopPlacement（Connect経路）', () => {
  it('接続済み契約では接続アカウント上で発行し、stripeAccountIdを記録する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb(connectSeed(true));

    const result = await startTopPlacement(db, {
      contractId: CONTRACT_ID,
      eventId: EVENT_ID,
      exhibitorId: EXHIBITOR_ID,
      exhibitorName: '店A',
      monthlyAmount: 3000,
    });

    expect(result.ok).toBe(true);
    const [params, options] = mocks.stripeSessionsCreate.mock.calls[0];
    expect(options).toEqual({ stripeAccount: ACCOUNT_ID });
    expect(params.mode).toBe('subscription');
    expect(params.metadata).toMatchObject({ kind: 'top-placement' });
    expect(params.subscription_data.metadata).toMatchObject({
      kind: 'top-placement',
    });
    const placement = await getTopPlacement(db, EVENT_ID, EXHIBITOR_ID);
    expect(placement?.stripeAccountId).toBe(ACCOUNT_ID);
    expect(placement?.stripeCustomerId).toBe('cus_connect');
  });

  it('Connect経路の契約は接続アカウント上で解約する', async () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_platform_test');
    const { db } = createFakeDb({
      ...connectSeed(true),
      [`events/${EVENT_ID}/topPlacements/${EXHIBITOR_ID}`]: {
        status: 'active',
        stripeCustomerId: 'cus_connect',
        stripeSubscriptionId: 'sub_connect',
        stripeAccountId: ACCOUNT_ID,
        monthlyAmount: 3000,
        checkoutUrl: null,
        checkoutSessionId: null,
        updatedAt: '2026-12-13T00:00:00.000Z',
      },
    });

    const result = await cancelTopPlacement(
      db,
      CONTRACT_ID,
      EVENT_ID,
      EXHIBITOR_ID,
    );

    expect(result.ok).toBe(true);
    expect(mocks.stripeSubscriptionsCancel).toHaveBeenCalledWith(
      'sub_connect',
      { stripeAccount: ACCOUNT_ID },
    );
    expect(mocks.setShopTopFeatured).toHaveBeenCalledWith(
      db,
      EVENT_ID,
      EXHIBITOR_ID,
      false,
    );
  });
});
