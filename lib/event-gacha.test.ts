// lib/event-gacha.test.ts
// ガチャの抽選（確率・在庫・1人1回・当選クーポン発行）と、
// スタンプ達成の無料クーポンとの分離をフェイク Firestore で検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { GachaPrize } from './event';
import type { EventExhibitor } from './event-coupon';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  store: new Map<string, Record<string, unknown>>(),
  autoId: 0,
}));

vi.mock('./event-store', () => ({
  getEvent: mocks.getEvent,
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => ({
      toDate: () => new Date('2026-12-13T00:00:00.000Z'),
    }),
  },
}));

type DocData = Record<string, unknown>;

function docSnapshot(path: string) {
  return {
    exists: mocks.store.has(path),
    id: path.split('/').pop() ?? path,
    data: () => mocks.store.get(path),
  };
}

function docRef(path: string): Record<string, unknown> {
  return {
    _path: path,
    id: path.split('/').pop() ?? path,
    get: async () => docSnapshot(path),
    collection: (name: string) => collectionRef(`${path}/${name}`),
  };
}

function collectionRef(path: string): Record<string, unknown> {
  return {
    doc: (id?: string) =>
      docRef(`${path}/${id ?? `auto-${++mocks.autoId}`}`),
    get: async () => {
      const docs = [...mocks.store.entries()]
        .filter(
          ([docPath]) =>
            docPath.startsWith(`${path}/`) &&
            !docPath.slice(path.length + 1).includes('/'),
        )
        .map(([docPath, data]) => ({
          id: docPath.split('/').pop() ?? docPath,
          ref: docRef(docPath),
          data: () => data,
        }));
      return { docs, empty: docs.length === 0 };
    },
    where: (field: string, _op: string, value: unknown) => ({
      get: async () => {
        const docs = [...mocks.store.entries()]
          .filter(
            ([docPath, data]) =>
              docPath.startsWith(`${path}/`) &&
              !docPath.slice(path.length + 1).includes('/') &&
              data[field] === value,
          )
          .map(([docPath, data]) => ({
            id: docPath.split('/').pop() ?? docPath,
            ref: docRef(docPath),
            data: () => data,
          }));
        return { docs, empty: docs.length === 0 };
      },
    }),
  };
}

const fakeDb = {
  collection: (name: string) => collectionRef(name),
  runTransaction: async (
    fn: (tx: {
      get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
      set: (
        ref: { _path: string },
        data: DocData,
        options?: { merge?: boolean },
      ) => void;
      update: (ref: { _path: string }, data: DocData) => void;
      delete: (ref: { _path: string }) => void;
    }) => Promise<unknown>,
  ) =>
    fn({
      get: (ref) => ref.get(),
      set: (ref, data, options) => {
        if (options?.merge && mocks.store.has(ref._path)) {
          mocks.store.set(ref._path, {
            ...mocks.store.get(ref._path),
            ...data,
          });
        } else {
          mocks.store.set(ref._path, { ...data });
        }
      },
      update: (ref, data) => {
        mocks.store.set(ref._path, {
          ...(mocks.store.get(ref._path) ?? {}),
          ...data,
        });
      },
      delete: (ref: { _path: string }) => {
        mocks.store.delete(ref._path);
      },
    }),
} as unknown as Firestore;

import {
  carryOverGacha,
  drawGacha,
  exhaustedGachaRanks,
  getGachaView,
  pickGachaPrize,
  planGachaCarryOver,
} from './event-gacha';
import { getStampCard, grantStamp, redeemFreeCoupon } from './event-stamp';

const EVENT_ID = 'ev-gacha';

function prize(
  rank: number,
  name: string,
  probability: number,
  stock: number | null = null,
): GachaPrize {
  return { rank, name, probability, stock };
}

function seedEvent(
  gachaEnabled: boolean,
  gachaPrizes: GachaPrize[],
  overrides: Record<string, unknown> = {},
) {
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    status: 'live',
    gachaEnabled,
    gachaPrizes,
    stampGoalCount: 1,
    stampRewardType: 'free-dish',
    stampBenefitText: '',
    defaultLocale: 'ja',
    ...overrides,
  });
}

function seedMember(memberId: string) {
  mocks.store.set(`events/${EVENT_ID}/members/${memberId}`, {});
}

function seedSubscriber(memberId: string, stampRound = 1) {
  mocks.store.set(`events/${EVENT_ID}/subscribers/${memberId}`, {
    stampRound,
  });
}

const shop: EventExhibitor = {
  id: 'shop-1',
  name: 'テスト店',
  email: null,
  address: null,
  hasAccessCode: true,
  lang: 'ja',
  kind: 'shop',
  source: 'admin',
  delistedAt: null,
  closedAt: null,
  stampCode: null,
  checkpointNumber: null,
  stampMethods: ['staff'],
  gpsCheck: false,
  velocityCheck: false,
  couponPaid: true,
  chatComment: '',
  chatIconUrl: null,
  lpPage: null,
  pageStyle: 'basic',
};

function docsUnder(collectionPath: string): Array<[string, DocData]> {
  return [...mocks.store.entries()].filter(
    ([path]) =>
      path.startsWith(`${collectionPath}/`) &&
      !path.slice(collectionPath.length + 1).includes('/'),
  );
}

beforeEach(() => {
  mocks.store.clear();
  mocks.autoId = 0;
  mocks.getEvent.mockReset();
});

describe('pickGachaPrize（確率の抽選）', () => {
  const prizes = [prize(1, 'お守り', 10), prize(2, 'お菓子', 20)];

  it('確率帯の境界どおりに当たる', () => {
    expect(pickGachaPrize(prizes, new Set(), () => 0)?.rank).toBe(1);
    expect(pickGachaPrize(prizes, new Set(), () => 0.0999)?.rank).toBe(1);
    expect(pickGachaPrize(prizes, new Set(), () => 0.1)?.rank).toBe(2);
    expect(pickGachaPrize(prizes, new Set(), () => 0.2999)?.rank).toBe(2);
  });

  it('合計確率を超えたらハズレ（残りはハズレ）', () => {
    expect(pickGachaPrize(prizes, new Set(), () => 0.3)).toBeNull();
    expect(pickGachaPrize(prizes, new Set(), () => 0.999)).toBeNull();
  });

  it('在庫切れの等位の帯に当たったらハズレ（再配分しない）', () => {
    const exhausted = new Set([1]);
    expect(pickGachaPrize(prizes, exhausted, () => 0)).toBeNull();
    expect(pickGachaPrize(prizes, exhausted, () => 0.15)?.rank).toBe(2);
  });

  it('確率0の等位は対象外で、確率帯も消費しない', () => {
    const withZero = [prize(1, 'お守り', 0), prize(2, 'お菓子', 20)];
    expect(pickGachaPrize(withZero, new Set(), () => 0)?.rank).toBe(2);
    expect(pickGachaPrize(withZero, new Set(), () => 0.2)).toBeNull();
  });
});

describe('exhaustedGachaRanks（在庫切れ判定）', () => {
  it('上限到達で在庫切れ、無制限は常に対象', () => {
    const prizes = [prize(1, 'A', 10, 2), prize(2, 'B', 10, null), prize(3, 'C', 10, 0)];
    const counts = new Map([
      [1, 2],
      [2, 999],
    ]);
    expect(exhaustedGachaRanks(prizes, counts)).toEqual(new Set([1, 3]));
  });
});

describe('drawGacha（抽選の実行）', () => {
  it('ガチャがオフなら 403（トグルオフで抽選を止める）', async () => {
    seedEvent(false, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    const result = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
    });
    expect(result).toEqual({
      ok: false,
      status: 403,
      error: 'このプロジェクトではガチャを実施していません',
    });
    expect(docsUnder(`events/${EVENT_ID}/gachaDraws`)).toHaveLength(0);
  });

  it('プロジェクトが無ければ 404、未登録の参加者は 403', async () => {
    mocks.getEvent.mockResolvedValue(null);
    await expect(
      drawGacha(fakeDb, { eventId: EVENT_ID, memberId: 'mem-1' }),
    ).resolves.toMatchObject({ ok: false, status: 404 });
    seedEvent(true, [prize(1, 'お守り', 100)]);
    await expect(
      drawGacha(fakeDb, { eventId: EVENT_ID, memberId: 'mem-x' }),
    ).resolves.toMatchObject({
      ok: false,
      status: 403,
      error: '先にプロジェクトへ登録してください',
    });
  });

  it('当選すると当選クーポンが発行され、当選数が数えられる', async () => {
    seedEvent(true, [prize(1, '500円引きクーポン', 100)]);
    seedMember('mem-1');
    const result = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyDrawn).toBe(false);
    expect(result.view).toMatchObject({
      enabled: true,
      drawn: true,
      rank: 1,
      prizeName: '500円引きクーポン',
    });
    expect(result.view.coupon).toMatchObject({ status: 'active' });
    // 当選クーポンは freeCoupons に kind='gacha' で発行される
    const coupons = docsUnder(`events/${EVENT_ID}/freeCoupons`);
    expect(coupons).toHaveLength(1);
    expect(coupons[0][1]).toMatchObject({
      memberId: 'mem-1',
      kind: 'gacha',
      gachaRank: 1,
      prizeName: '500円引きクーポン',
      status: 'active',
    });
    expect(result.view.coupon?.id).toBe(coupons[0][0].split('/').pop());
    expect(
      mocks.store.get(`events/${EVENT_ID}/gachaPrizeCounts/${EVENT_ID}`),
    ).toEqual({ eventId: EVENT_ID, counts: { '1': 1 } });
  });

  it('2回目は引かずに同じ結果を返し、当選数もクーポンも増えない（1人1回）', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    const second = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.alreadyDrawn).toBe(true);
    expect(second.view.rank).toBe(1);
    expect(docsUnder(`events/${EVENT_ID}/freeCoupons`)).toHaveLength(1);
    expect(
      mocks.store.get(`events/${EVENT_ID}/gachaPrizeCounts/${EVENT_ID}`),
    ).toEqual({ eventId: EVENT_ID, counts: { '1': 1 } });
  });

  it('ハズレも記録され、クーポンは発行されず引き直しもできない', async () => {
    seedEvent(true, [prize(1, 'お守り', 10)]);
    seedMember('mem-1');
    const first = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0.5,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.view).toMatchObject({ drawn: true, rank: null, coupon: null });
    const second = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.alreadyDrawn).toBe(true);
    expect(second.view.rank).toBeNull();
    expect(docsUnder(`events/${EVENT_ID}/freeCoupons`)).toHaveLength(0);
    expect(
      mocks.store.has(`events/${EVENT_ID}/gachaPrizeCounts/${EVENT_ID}`),
    ).toBe(false);
  });

  it('当選上限に達した等位は、帯に当たってもハズレになる', async () => {
    seedEvent(true, [prize(1, '限定クーポン', 50, 1), prize(2, 'お菓子', 50)]);
    seedMember('mem-1');
    seedMember('mem-2');
    seedMember('mem-3');
    const first = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(first.ok && first.view.rank).toBe(1);
    const second = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-2',
      random: () => 0,
    });
    expect(second.ok && second.view.rank).toBeNull();
    const third = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-3',
      random: () => 0.6,
    });
    expect(third.ok && third.view.rank).toBe(2);
    expect(
      mocks.store.get(`events/${EVENT_ID}/gachaPrizeCounts/${EVENT_ID}`),
    ).toEqual({ eventId: EVENT_ID, counts: { '1': 1, '2': 1 } });
  });

  it('当選クーポンは参加店で消し込め、状態に使用済みが反映される', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    const drawn = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    if (!drawn.ok || !drawn.view.coupon) throw new Error('seed failed');
    const redeemed = await redeemFreeCoupon(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      freeCouponId: drawn.view.coupon.id,
    });
    expect(redeemed).toEqual({
      ok: true,
      freeCouponId: drawn.view.coupon.id,
      kind: 'gacha',
    });
    const view = await getGachaView(fakeDb, EVENT_ID, 'mem-1');
    expect(view?.coupon).toMatchObject({
      status: 'used',
      usedExhibitorName: 'テスト店',
    });
    // 二重消込はできない
    const again = await redeemFreeCoupon(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      freeCouponId: drawn.view.coupon.id,
    });
    expect(again).toMatchObject({ ok: false, status: 409 });
  });

  it('ガチャをオフにしても、抽選済みの結果と当選クーポンは読み返せる', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    seedEvent(false, [prize(1, 'お守り', 100)]);
    const view = await getGachaView(fakeDb, EVENT_ID, 'mem-1');
    expect(view).toMatchObject({ enabled: false, drawn: true, rank: 1 });
    expect(view?.coupon).toMatchObject({ status: 'active' });
  });
});

describe('スタンプ達成との分離', () => {
  it('ガチャ当選はスタンプ記録・周の進行に影響しない', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    seedSubscriber('mem-1', 2);
    const result = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(result.ok).toBe(true);
    // スタンプは1つも作られず、周も進まない
    expect(docsUnder(`events/${EVENT_ID}/stamps`)).toHaveLength(0);
    expect(
      mocks.store.get(`events/${EVENT_ID}/subscribers/mem-1`)?.stampRound,
    ).toBe(2);
    // スタンプカードの無料クーポン一覧にガチャ当選クーポンは出ない
    const card = await getStampCard(fakeDb, EVENT_ID, 'mem-1');
    expect(card?.freeCoupons).toEqual([]);
    expect(card?.countInRound).toBe(0);
  });

  it('スタンプ達成はガチャの抽選記録に影響せず、達成クーポンは stamp 種別で出る', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-1');
    seedSubscriber('mem-1', 1);
    // 達成個数1でスタンプを押すと達成クーポンが発行される
    const granted = await grantStamp(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      memberId: 'mem-1',
    });
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;
    expect(granted.completed).toBe(true);
    // ガチャの抽選記録は作られていない
    expect(docsUnder(`events/${EVENT_ID}/gachaDraws`)).toHaveLength(0);
    const coupons = docsUnder(`events/${EVENT_ID}/freeCoupons`);
    expect(coupons).toHaveLength(1);
    expect(coupons[0][1]).toMatchObject({ kind: 'stamp', memberId: 'mem-1' });
    // スタンプ達成の後でもガチャは通常どおり引ける
    const drawn = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(drawn.ok).toBe(true);
    if (!drawn.ok) return;
    expect(drawn.alreadyDrawn).toBe(false);
    expect(drawn.view.rank).toBe(1);
    // スタンプカードには達成クーポンだけが出て、ガチャ分は混ざらない
    const card = await getStampCard(fakeDb, EVENT_ID, 'mem-1');
    expect(card?.freeCoupons.map((c) => c.kind)).toEqual(['stamp']);
  });

  it('ガチャでハズレてもスタンプ達成の発行は通常どおり行われる', async () => {
    seedEvent(true, [prize(1, 'お守り', 10)]);
    seedMember('mem-1');
    seedSubscriber('mem-1', 1);
    await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0.5,
    });
    const granted = await grantStamp(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      memberId: 'mem-1',
    });
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;
    expect(granted.completed).toBe(true);
    expect(granted.freeCouponId).not.toBeNull();
    const card = await getStampCard(fakeDb, EVENT_ID, 'mem-1');
    expect(card?.freeCoupons.map((c) => c.kind)).toEqual(['stamp']);
  });
});

describe('途中の特典（マイルストーン）との分離', () => {
  it('ガチャ当選後も途中の特典は通常どおり発行され、特典発行は抽選記録を作らない', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)], {
      stampGoalCount: 3,
      stampMilestones: [
        {
          count: 1,
          rewardType: 'benefit',
          benefitText: '途中の特典',
          useFrom: null,
          useUntil: null,
        },
      ],
    });
    seedMember('mem-1');
    seedSubscriber('mem-1', 1);
    // 先にガチャで当選する
    const drawn = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-1',
      random: () => 0,
    });
    expect(drawn.ok).toBe(true);
    const drawBefore = mocks.store.get(
      `events/${EVENT_ID}/gachaDraws/mem-1`,
    );
    // スタンプ1個で途中の特典が発行される（達成はまだ）
    const granted = await grantStamp(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      memberId: 'mem-1',
    });
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;
    expect(granted.completed).toBe(false);
    expect(granted.milestoneFreeCouponIds).toHaveLength(1);
    // 特典クーポンは stamp 種別＋途中の特典の印つき。ガチャ分と混ざらない
    const milestoneCoupon = mocks.store.get(
      `events/${EVENT_ID}/freeCoupons/${granted.milestoneFreeCouponIds[0]}`,
    );
    expect(milestoneCoupon).toMatchObject({
      kind: 'stamp',
      milestoneCount: 1,
      memberId: 'mem-1',
    });
    // 抽選記録は特典発行で変わっていない（増えも消えもしない）
    expect(docsUnder(`events/${EVENT_ID}/gachaDraws`)).toHaveLength(1);
    expect(mocks.store.get(`events/${EVENT_ID}/gachaDraws/mem-1`)).toEqual(
      drawBefore,
    );
    // スタンプカードには途中の特典だけが出て、ガチャ当選は出ない
    const card = await getStampCard(fakeDb, EVENT_ID, 'mem-1');
    expect(card?.freeCoupons.map((c) => c.kind)).toEqual(['stamp']);
    expect(card?.freeCoupons[0]?.milestoneCount).toBe(1);
  });

  it('途中の特典の発行だけではガチャの抽選記録は作られない', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)], {
      stampGoalCount: 3,
      stampMilestones: [
        {
          count: 1,
          rewardType: 'benefit',
          benefitText: '途中の特典',
          useFrom: null,
          useUntil: null,
        },
      ],
    });
    seedMember('mem-1');
    seedSubscriber('mem-1', 1);
    const granted = await grantStamp(fakeDb, {
      eventId: EVENT_ID,
      exhibitor: shop,
      memberId: 'mem-1',
    });
    expect(granted.ok).toBe(true);
    expect(docsUnder(`events/${EVENT_ID}/gachaDraws`)).toHaveLength(0);
    expect(docsUnder(`events/${EVENT_ID}/gachaPrizeCounts`)).toHaveLength(0);
  });
});

describe('機種変引き継ぎ（S9 基盤から呼ぶ移動ロジック）', () => {
  const ts = (iso: string) => ({ toDate: () => new Date(iso) });

  it('残る記録の判定: 新しい方が残り、同日時は新端末側が残る', () => {
    expect(planGachaCarryOver(null, null)).toEqual({
      surviving: null,
      survivingCouponId: null,
    });
    expect(
      planGachaCarryOver(
        { drawnAt: ts('2026-12-13T00:00:00Z'), freeCouponId: 'c-old' },
        null,
      ),
    ).toEqual({ surviving: 'old', survivingCouponId: 'c-old' });
    expect(
      planGachaCarryOver(
        { drawnAt: ts('2026-12-13T00:00:00Z'), freeCouponId: 'c-old' },
        { drawnAt: ts('2026-12-14T00:00:00Z'), freeCouponId: 'c-new' },
      ),
    ).toEqual({ surviving: 'new', survivingCouponId: 'c-new' });
    expect(
      planGachaCarryOver(
        { drawnAt: ts('2026-12-13T00:00:00Z'), freeCouponId: 'c-old' },
        { drawnAt: ts('2026-12-13T00:00:00Z'), freeCouponId: 'c-new' },
      ),
    ).toEqual({ surviving: 'new', survivingCouponId: 'c-new' });
  });

  it('旧端末の抽選記録と当選クーポンを新 memberId へ移し、旧記録を消す', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    seedMember('mem-old');
    await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-old',
      random: () => 0,
    });
    const plan = await carryOverGacha(fakeDb, {
      eventId: EVENT_ID,
      oldMemberId: 'mem-old',
      newMemberId: 'mem-new',
    });
    expect(plan.surviving).toBe('old');
    expect(
      mocks.store.has(`events/${EVENT_ID}/gachaDraws/mem-old`),
    ).toBe(false);
    expect(
      mocks.store.get(`events/${EVENT_ID}/gachaDraws/mem-new`),
    ).toMatchObject({ memberId: 'mem-new', rank: 1 });
    const coupons = docsUnder(`events/${EVENT_ID}/freeCoupons`);
    expect(coupons).toHaveLength(1);
    expect(coupons[0][1]).toMatchObject({
      kind: 'gacha',
      memberId: 'mem-new',
    });
    // 新端末では引き直せない（既存記録が返る）
    seedMember('mem-new');
    const redraw = await drawGacha(fakeDb, {
      eventId: EVENT_ID,
      memberId: 'mem-new',
      random: () => 0,
    });
    expect(redraw.ok).toBe(true);
    if (redraw.ok) expect(redraw.alreadyDrawn).toBe(true);
  });

  it('両端末で引いていたら新しい方の記録とクーポンだけが残る', async () => {
    seedEvent(true, [prize(1, 'お守り', 100)]);
    mocks.store.set(`events/${EVENT_ID}/gachaDraws/mem-old`, {
      memberId: 'mem-old',
      rank: 1,
      prizeName: '旧景品',
      freeCouponId: 'coupon-old',
      drawnAt: ts('2026-12-13T00:00:00Z'),
    });
    mocks.store.set(`events/${EVENT_ID}/gachaDraws/mem-new`, {
      memberId: 'mem-new',
      rank: 1,
      prizeName: '新景品',
      freeCouponId: 'coupon-new',
      drawnAt: ts('2026-12-14T00:00:00Z'),
    });
    mocks.store.set(`events/${EVENT_ID}/freeCoupons/coupon-old`, {
      memberId: 'mem-old',
      kind: 'gacha',
      status: 'active',
    });
    mocks.store.set(`events/${EVENT_ID}/freeCoupons/coupon-new`, {
      memberId: 'mem-new',
      kind: 'gacha',
      status: 'active',
    });
    // スタンプ達成クーポンは引き継ぎ対象外（触らない）
    mocks.store.set(`events/${EVENT_ID}/freeCoupons/coupon-stamp`, {
      memberId: 'mem-old',
      kind: 'stamp',
      status: 'active',
    });
    const plan = await carryOverGacha(fakeDb, {
      eventId: EVENT_ID,
      oldMemberId: 'mem-old',
      newMemberId: 'mem-new',
    });
    expect(plan).toEqual({
      surviving: 'new',
      survivingCouponId: 'coupon-new',
    });
    expect(
      mocks.store.has(`events/${EVENT_ID}/gachaDraws/mem-old`),
    ).toBe(false);
    expect(
      mocks.store.get(`events/${EVENT_ID}/gachaDraws/mem-new`),
    ).toMatchObject({ prizeName: '新景品' });
    expect(
      mocks.store.has(`events/${EVENT_ID}/freeCoupons/coupon-old`),
    ).toBe(false);
    expect(
      mocks.store.get(`events/${EVENT_ID}/freeCoupons/coupon-new`),
    ).toMatchObject({ memberId: 'mem-new' });
    expect(
      mocks.store.get(`events/${EVENT_ID}/freeCoupons/coupon-stamp`),
    ).toMatchObject({ memberId: 'mem-old' });
  });
});
