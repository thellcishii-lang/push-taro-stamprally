// lib/event-ads-apply.test.ts
// 広告 Webhook 効果の反映: 支払い記録と、突き合わせ後の後着 Webhook の
// 二重記録防止（請求書IDの突合）をフェイク Firestore で検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

const mocks = vi.hoisted(() => ({
  getOrganizer: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  listEventsByOwner: vi.fn(),
  getEvent: vi.fn(),
}));

vi.mock('./organizers', () => ({
  getOrganizer: mocks.getOrganizer,
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));

vi.mock('./event-store', () => ({
  listEventsByOwner: mocks.listEventsByOwner,
  getEvent: mocks.getEvent,
}));

const { applyAdWebhookEffect, getAdPlacement } = await import('./event-ads');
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
    };
  }

  const db = {
    collection: (name: string) => collectionRef(name),
  };
  return { db: db as unknown as Firestore, store };
}

const EVENT_ID = 'event-1';
const CONTRACT_ID = 'contract-1';
const PLACEMENT_PATH = `events/${EVENT_ID}/adPlacements/shop-1`;
const PAYMENTS_PREFIX = `events/${EVENT_ID}/billingPayments/`;

function placementSeed(
  overrides: Record<string, unknown> = {},
): Record<string, Record<string, unknown>> {
  return {
    [PLACEMENT_PATH]: {
      status: 'unpaid',
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      stripeAccountId: 'acct_1',
      monthlyAmount: 10000,
      checkoutUrl: 'https://checkout.stripe.com/pay/cs_1',
      checkoutSessionId: 'cs_1',
      updatedAt: '2026-12-13T00:00:00.000Z',
      ...overrides,
    },
  };
}

function adInvoicePaidEvent(eventId: string): StripeWebhookEventLike {
  return {
    id: eventId,
    type: 'invoice.paid',
    created: 1_762_000_000,
    data: {
      object: {
        id: 'in_1',
        status: 'paid',
        amount_paid: 10000,
        customer: 'cus_1',
        subscription: 'sub_1',
        status_transitions: { paid_at: 1_762_000_100 },
        metadata: {
          kind: 'ad-placement',
          eventId: EVENT_ID,
          exhibitorId: 'shop-1',
        },
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOrganizer.mockResolvedValue({
    contractId: CONTRACT_ID,
    ownerUid: 'owner-1',
  });
  mocks.listEventsByOwner.mockResolvedValue([{ id: EVENT_ID }]);
});

describe('applyAdWebhookEffect', () => {
  it('invoice.paid で契約中になり kind 付き支払い記録が残る', async () => {
    const { db, store } = createFakeDb(placementSeed());
    const result = await applyAdWebhookEffect(
      db,
      CONTRACT_ID,
      adInvoicePaidEvent('evt_1'),
    );
    expect(result).toEqual({ applied: true, duplicate: false });
    const placement = await getAdPlacement(db, EVENT_ID, 'shop-1');
    expect(placement?.status).toBe('active');
    expect(store.get(`${PAYMENTS_PREFIX}evt_1`)?.data).toMatchObject({
      exhibitorId: 'shop-1',
      kind: 'ad-placement',
      amount: 10000,
      status: 'paid',
      stripeInvoiceId: 'in_1',
    });
  });

  it('突き合わせで先に記録した支払いへの後着 Webhook は重複として止まる', async () => {
    const { db, store } = createFakeDb({
      ...placementSeed({ status: 'active' }),
      [`${PAYMENTS_PREFIX}reconcile:invoice:in_1`]: {
        exhibitorId: 'shop-1',
        kind: 'ad-placement',
        amount: 10000,
        status: 'paid',
        paidAt: '2026-12-13T00:00:00.000Z',
        occurredAt: '2026-12-13T00:00:00.000Z',
        stripeEventId: 'reconcile:invoice:in_1',
        stripeInvoiceId: 'in_1',
      },
    });
    const result = await applyAdWebhookEffect(
      db,
      CONTRACT_ID,
      adInvoicePaidEvent('evt_late'),
    );
    expect(result).toEqual({ applied: false, duplicate: true });
    expect(store.has(`${PAYMENTS_PREFIX}evt_late`)).toBe(false);
  });
});
