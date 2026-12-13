// lib/exhibitor-admin.test.ts
// 参加店の基本情報編集（updateExhibitorBasicInfo）と削除
// （deleteExhibitor）のテスト。Firestore は events/{eventId} 配下の
// doc 取得・更新・削除、一覧、where(==)＋limit だけを再現するフェイク。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeStore = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
}));

vi.mock('./firebase-admin', () => {
  const key = (eventId: string, collection: string, id: string) =>
    `${eventId}/${collection}/${id}`;
  const entriesFor = (eventId: string, collection: string) =>
    [...fakeStore.docs.entries()].filter(([k]) =>
      k.startsWith(`${eventId}/${collection}/`),
    );
  const collectionRef = (eventId: string, collection: string) => ({
    doc: (id: string) => ({
      get: async () => {
        const data = fakeStore.docs.get(key(eventId, collection, id));
        return { exists: data !== undefined, id, data: () => data };
      },
      update: async (patch: Record<string, unknown>) => {
        const k = key(eventId, collection, id);
        const current = fakeStore.docs.get(k);
        if (!current) throw new Error(`更新対象がありません: ${k}`);
        fakeStore.docs.set(k, { ...current, ...patch });
      },
      delete: async () => {
        fakeStore.docs.delete(key(eventId, collection, id));
      },
      set: async (data: Record<string, unknown>) => {
        fakeStore.docs.set(key(eventId, collection, id), { ...data });
      },
    }),
    get: async () => ({
      docs: entriesFor(eventId, collection).map(([k, data]) => ({
        id: k.split('/')[2],
        data: () => data,
      })),
    }),
    where: (field: string, _op: string, value: unknown) => {
      const run = (limitCount?: number) => {
        let entries = entriesFor(eventId, collection).filter(
          ([, data]) => data[field] === value,
        );
        if (limitCount !== undefined) entries = entries.slice(0, limitCount);
        return {
          docs: entries.map(([k, data]) => ({
            id: k.split('/')[2],
            data: () => data,
          })),
          empty: entries.length === 0,
        };
      };
      return {
        limit: (n: number) => ({ get: async () => run(n) }),
        get: async () => run(),
      };
    },
  });
  return {
    db: {
      collection: () => ({
        doc: (eventId: string) => ({
          collection: (name: string) => collectionRef(eventId, name),
        }),
      }),
    },
  };
});

import {
  deleteExhibitor,
  shopBillingHasSubstance,
  updateExhibitorBasicInfo,
} from './exhibitor-admin';

const EVENT_ID = 'event-1';

function seedExhibitor(id: string, data: Record<string, unknown>) {
  fakeStore.docs.set(`${EVENT_ID}/exhibitors/${id}`, data);
}

function seedRecord(
  collection: string,
  id: string,
  data: Record<string, unknown>,
) {
  fakeStore.docs.set(`${EVENT_ID}/${collection}/${id}`, data);
}

function storedExhibitor(id: string) {
  return fakeStore.docs.get(`${EVENT_ID}/exhibitors/${id}`);
}

const SHOP: Record<string, unknown> = {
  name: '山田商店',
  email: 'yamada@example.com',
  accessCode: 'scrypt$16384$8$1$c2FsdA$aGFzaA',
  kind: 'shop',
  stampCode: 'ABC123',
  checkpointNumber: 3,
  stampMethods: ['staff'],
};

beforeEach(() => {
  fakeStore.docs.clear();
});

describe('updateExhibitorBasicInfo', () => {
  it('名前だけを更新できる（メール・種類・パスワードはそのまま）', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      name: '山田商店（本店）',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exhibitor.name).toBe('山田商店（本店）');
    expect(result.exhibitor.email).toBe('yamada@example.com');
    expect(storedExhibitor('shop-1')?.accessCode).toBe(SHOP.accessCode);
  });

  it('メールアドレスを更新できる（正規化され、パスワードは変わらない）', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      email: '  New@Example.com ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exhibitor.email).toBe('new@example.com');
    expect(storedExhibitor('shop-1')?.accessCode).toBe(SHOP.accessCode);
  });

  it('同じメールが他の参加店にあれば 409', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedExhibitor('shop-2', { ...SHOP, email: 'other@example.com' });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      email: 'other@example.com',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(storedExhibitor('shop-1')?.email).toBe('yamada@example.com');
  });

  it('閉店扱いのレコードが持つメールは重複とみなさない', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedExhibitor('shop-old', {
      ...SHOP,
      email: 'reuse@example.com',
      closedAt: '2026-01-01T00:00:00.000Z',
    });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      email: 'reuse@example.com',
    });
    expect(result.ok).toBe(true);
  });

  it('メール形式が不正なら 400、空の名前も 400', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const badEmail = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      email: 'not-an-email',
    });
    expect(badEmail.ok).toBe(false);
    if (!badEmail.ok) expect(badEmail.status).toBe(400);
    const badName = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      name: '   ',
    });
    expect(badName.ok).toBe(false);
    if (!badName.ok) expect(badName.status).toBe(400);
  });

  it('参加店→協賛ではスタンプコードと番号を外す', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      kind: 'advertiser',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exhibitor.kind).toBe('advertiser');
    expect(result.exhibitor.stampCode).toBeNull();
    expect(result.exhibitor.checkpointNumber).toBeNull();
  });

  it('協賛→参加店ではスタンプコードと認証方法の既定値を補う', async () => {
    seedExhibitor('ad-1', {
      name: '協賛社',
      email: 'ad@example.com',
      accessCode: 'scrypt$16384$8$1$c2FsdA$aGFzaA',
      kind: 'advertiser',
      stampCode: null,
      stampMethods: [],
    });
    const result = await updateExhibitorBasicInfo(EVENT_ID, 'ad-1', {
      kind: 'shop',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exhibitor.kind).toBe('shop');
    expect(result.exhibitor.stampCode).toBeTruthy();
    expect(result.exhibitor.stampMethods).toEqual(['staff']);
  });

  it('スポットとの種類変更は 400', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const toSpot = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {
      kind: 'spot',
    });
    expect(toSpot.ok).toBe(false);
    if (!toSpot.ok) expect(toSpot.status).toBe(400);

    seedExhibitor('spot-1', {
      name: '展望台',
      email: null,
      kind: 'spot',
      stampCode: 'SPOT01',
      stampMethods: ['placed'],
    });
    const fromSpot = await updateExhibitorBasicInfo(EVENT_ID, 'spot-1', {
      kind: 'shop',
    });
    expect(fromSpot.ok).toBe(false);
    if (!fromSpot.ok) expect(fromSpot.status).toBe(400);
    // スポットの名前だけの編集はできる
    const renamed = await updateExhibitorBasicInfo(EVENT_ID, 'spot-1', {
      name: '展望台（北）',
    });
    expect(renamed.ok).toBe(true);
  });

  it('存在しない参加店は 404、変更項目なしは 400', async () => {
    const missing = await updateExhibitorBasicInfo(EVENT_ID, 'nope', {
      name: 'x',
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(404);

    seedExhibitor('shop-1', { ...SHOP });
    const empty = await updateExhibitorBasicInfo(EVENT_ID, 'shop-1', {});
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.status).toBe(400);
  });
});

describe('shopBillingHasSubstance', () => {
  it('無料登録の印（active・月額0・Stripe未連携）は実体なし', () => {
    expect(
      shopBillingHasSubstance({
        status: 'active',
        monthlyAmount: 0,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
      }),
    ).toBe(false);
    expect(shopBillingHasSubstance({ status: 'none' })).toBe(false);
    expect(
      shopBillingHasSubstance({ status: 'canceled', monthlyAmount: 0 }),
    ).toBe(false);
  });

  it('Stripe連携・未払い・月額ありは実体あり', () => {
    expect(
      shopBillingHasSubstance({ stripeSubscriptionId: 'sub_123' }),
    ).toBe(true);
    expect(shopBillingHasSubstance({ status: 'past_due' })).toBe(true);
    expect(shopBillingHasSubstance({ status: 'suspended' })).toBe(true);
    expect(
      shopBillingHasSubstance({ status: 'active', monthlyAmount: 3000 }),
    ).toBe(true);
  });
});

describe('deleteExhibitor', () => {
  it('履歴が無ければ削除できる', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(true);
    expect(storedExhibitor('shop-1')).toBeUndefined();
  });

  it('存在しない参加店は 404', async () => {
    const result = await deleteExhibitor(EVENT_ID, 'nope');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(404);
  });

  it('クーポンがあれば 409 で消えない（承認待ちの店舗クーポンも同じ）', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedRecord('coupons', 'coupon-1', {
      exhibitorId: 'shop-1',
      approvalStatus: 'pending',
      issuedBy: 'shop',
    });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.blockers).toContain('クーポン');
    expect(storedExhibitor('shop-1')).toBeDefined();
  });

  it('スタンプ・レビュー・支払い記録・プッシュ申請があれば 409', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedRecord('stamps', 'stamp-1', { exhibitorId: 'shop-1' });
    seedRecord('reviews', 'member_shop-1', { exhibitorId: 'shop-1' });
    seedRecord('billingPayments', 'pay-1', { exhibitorId: 'shop-1' });
    seedRecord('pushRequests', 'req-1', { exhibitorId: 'shop-1' });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        'スタンプの履歴',
        'レビュー',
        '支払い記録',
        'プッシュ送信の申請',
      ]),
    );
    expect(storedExhibitor('shop-1')).toBeDefined();
  });

  it('広告・トップ掲載・店舗課金の契約記録があれば 409', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedRecord('adPlacements', 'shop-1', { status: 'active' });
    seedRecord('topPlacements', 'shop-1', { status: 'active' });
    seedRecord('shopBillings', 'shop-1', {
      status: 'active',
      monthlyAmount: 0,
      stripeCustomerId: 'cus_123',
      stripeSubscriptionId: 'sub_123',
    });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        '広告の契約記録',
        'トップ掲載の契約記録',
        '店舗課金の契約記録',
      ]),
    );
  });

  it('実体の無い店舗課金レコードは残骸として一緒に消える', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedRecord('shopBillings', 'shop-1', {
      status: 'active',
      monthlyAmount: 0,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
    });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(true);
    expect(storedExhibitor('shop-1')).toBeUndefined();
    expect(fakeStore.docs.get(`${EVENT_ID}/shopBillings/shop-1`)).toBeUndefined();
  });

  it('他の参加店の履歴は削除を妨げない', async () => {
    seedExhibitor('shop-1', { ...SHOP });
    seedExhibitor('shop-2', { ...SHOP, email: 'other@example.com' });
    seedRecord('coupons', 'coupon-9', { exhibitorId: 'shop-2' });
    seedRecord('stamps', 'stamp-9', { exhibitorId: 'shop-2' });
    const result = await deleteExhibitor(EVENT_ID, 'shop-1');
    expect(result.ok).toBe(true);
  });
  it('広告の申請版・掲載版があれば 409（契約記録が無くても消えない）', async () => {
    seedExhibitor('adv-1', {
      ...SHOP,
      kind: 'advertiser',
      ad: {
        live: null,
        pending: { imageUrl: null, title: '広告', text: '本文', linkUrl: null },
        pendingSubmittedAt: '2026-12-13T00:00:00.000Z',
        approvedAt: null,
        lastRejectedAt: null,
      },
    });
    const result = await deleteExhibitor(EVENT_ID, 'adv-1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.blockers).toContain('広告の申請・掲載内容');
    expect(result.error).toContain('広告主');
    expect(storedExhibitor('adv-1')).toBeDefined();
  });

  it('広告の申込記録があれば 409', async () => {
    seedExhibitor('adv-1', { ...SHOP, kind: 'advertiser' });
    seedRecord('applications', 'app-1', { plannedExhibitorId: 'adv-1' });
    const result = await deleteExhibitor(EVENT_ID, 'adv-1');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.blockers).toContain('広告の申込記録');
    expect(storedExhibitor('adv-1')).toBeDefined();
  });
});
