// lib/event-stamp.test.ts
// スタンプの純粋ロジック: ドキュメントID構成、達成判定、現在の周の解決、
// 取消し可否。Firestore を使う処理（grantStamp 等）はルートテスト側で
// lib をモックして検証する。
import type { Firestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventExhibitor } from './event-coupon';
import {
  buildStampRewardSnapshot,
  evaluateSequentialStamp,
  evaluateStampCancel,
  evaluateStampVelocity,
  getPlacedQrCheckpointInfo,
  getRotatingCheckpointInfo,
  getStampCard,
  grantedAtMillis,
  grantStamp,
  grantStampByPlacedQr,
  grantStampByRotatingQr,
  isFreeCouponUseAllowedOn,
  isRoundCompleted,
  parseStampMethod,
  redeemFreeCoupon,
  resolveCurrentRound,
  stampIdFor,
} from './event-stamp';
import {
  buildRotatingCode,
  rotatingWindowIndex,
} from './stamp-rotating';

const storeMocks = vi.hoisted(() => ({ getEvent: vi.fn() }));
vi.mock('./event-store', () => ({ getEvent: storeMocks.getEvent }));

describe('stampIdFor', () => {
  it('memberId・周・参加店ID から一意なIDを作る', () => {
    expect(stampIdFor('member-a', 1, 'shop-a')).toBe('member-a_1_shop-a');
    expect(stampIdFor('member-a', 2, 'shop-a')).not.toBe(
      stampIdFor('member-a', 1, 'shop-a'),
    );
    expect(stampIdFor('member-a', 1, 'shop-b')).not.toBe(
      stampIdFor('member-a', 1, 'shop-a'),
    );
  });
});

describe('isRoundCompleted', () => {
  it('達成個数に届いたら達成', () => {
    expect(isRoundCompleted(5, 5)).toBe(true);
    expect(isRoundCompleted(6, 5)).toBe(true);
    expect(isRoundCompleted(4, 5)).toBe(false);
    expect(isRoundCompleted(0, 5)).toBe(false);
    expect(isRoundCompleted(1, 1)).toBe(true);
  });
});

describe('resolveCurrentRound', () => {
  it('保存済みの stampRound があればそれが正', () => {
    expect(resolveCurrentRound(3, [1, 1, 2], 5)).toBe(3);
    expect(resolveCurrentRound(1, [], 5)).toBe(1);
  });
  it('保存が無くスタンプも無ければ 1周目', () => {
    expect(resolveCurrentRound(undefined, [], 5)).toBe(1);
    expect(resolveCurrentRound(null, [], 5)).toBe(1);
  });
  it('保存が無ければ実績の最大周を引き継ぐ（未達成ならその周）', () => {
    expect(resolveCurrentRound(undefined, [1, 1, 2], 5)).toBe(2);
  });
  it('最大周が達成済みなら次の周に進める', () => {
    expect(resolveCurrentRound(undefined, [2, 2, 2, 2, 2], 5)).toBe(3);
  });
  it('不正な保存値は実績からの復元に倒す', () => {
    expect(resolveCurrentRound(0, [1], 5)).toBe(1);
    expect(resolveCurrentRound('2', [2, 2], 5)).toBe(2);
  });
});

describe('evaluateStampCancel', () => {
  const today = '2026-11-14';
  const stamp = {
    exhibitorId: 'shop-a',
    round: 2,
    grantedDateJst: today,
  };
  it('自店・当日・現在の周なら取り消せる', () => {
    expect(evaluateStampCancel(stamp, 'shop-a', 2, today)).toEqual({
      allowed: true,
    });
  });
  it('他店のスタンプは取り消せない', () => {
    expect(evaluateStampCancel(stamp, 'shop-b', 2, today)).toEqual({
      allowed: false,
      reason: 'not-owner',
    });
  });
  it('過去の周のスタンプは取り消せない', () => {
    expect(evaluateStampCancel(stamp, 'shop-a', 3, today)).toEqual({
      allowed: false,
      reason: 'not-current-round',
    });
  });
  it('当日以外のスタンプは取り消せない', () => {
    expect(
      evaluateStampCancel(
        { ...stamp, grantedDateJst: '2026-11-13' },
        'shop-a',
        2,
        today,
      ),
    ).toEqual({ allowed: false, reason: 'not-today' });
  });
});

describe('buildStampRewardSnapshot（発行クーポンへの特典スナップショット）', () => {
  it('free-dish では従来どおりの種別で、内容は空（設定に残る文面は写さない）', () => {
    expect(
      buildStampRewardSnapshot({
        stampRewardType: 'free-dish',
        stampBenefitText: '前に特典で使っていた文面',
        stampRewardUseFrom: null,
        stampRewardUseUntil: null,
      }),
    ).toEqual({
      rewardType: 'free-dish',
      benefitText: '',
      useFrom: null,
      useUntil: null,
    });
  });
  it('benefit では種類と内容をそのまま写す', () => {
    expect(
      buildStampRewardSnapshot({
        stampRewardType: 'benefit',
        stampBenefitText: '特製グッズをプレゼント',
        stampRewardUseFrom: null,
        stampRewardUseUntil: null,
      }),
    ).toEqual({
      rewardType: 'benefit',
      benefitText: '特製グッズをプレゼント',
      useFrom: null,
      useUntil: null,
    });
  });
  it('使用期間は種類によらずそのまま写す', () => {
    expect(
      buildStampRewardSnapshot({
        stampRewardType: 'free-dish',
        stampBenefitText: '',
        stampRewardUseFrom: '2026-12-20',
        stampRewardUseUntil: '2027-01-10',
      }),
    ).toEqual({
      rewardType: 'free-dish',
      benefitText: '',
      useFrom: '2026-12-20',
      useUntil: '2027-01-10',
    });
  });
  it('発行後に設定を変えても、作成済みスナップショットは変わらない', () => {
    const issued = buildStampRewardSnapshot({
      stampRewardType: 'benefit',
      stampBenefitText: '発行時点の特典',
      stampRewardUseFrom: '2026-12-01',
      stampRewardUseUntil: '2026-12-31',
    });
    // 設定変更を模して別オブジェクトを作っても issued は不変
    buildStampRewardSnapshot({
      stampRewardType: 'free-dish',
      stampBenefitText: '',
      stampRewardUseFrom: null,
      stampRewardUseUntil: null,
    });
    expect(issued).toEqual({
      rewardType: 'benefit',
      benefitText: '発行時点の特典',
      useFrom: '2026-12-01',
      useUntil: '2026-12-31',
    });
  });
});

describe('isFreeCouponUseAllowedOn（特典クーポンの使用期間判定）', () => {
  it('制限なし（null）は常に使える', () => {
    expect(
      isFreeCouponUseAllowedOn({ useFrom: null, useUntil: null }, '2026-12-13'),
    ).toBe(true);
  });

  it('開始日より前は使えず、開始日当日は使える', () => {
    const coupon = { useFrom: '2026-12-20', useUntil: null };
    expect(isFreeCouponUseAllowedOn(coupon, '2026-12-19')).toBe(false);
    expect(isFreeCouponUseAllowedOn(coupon, '2026-12-20')).toBe(true);
  });

  it('終了日当日は使え、終了日を過ぎると使えない', () => {
    const coupon = { useFrom: null, useUntil: '2027-01-10' };
    expect(isFreeCouponUseAllowedOn(coupon, '2027-01-10')).toBe(true);
    expect(isFreeCouponUseAllowedOn(coupon, '2027-01-11')).toBe(false);
  });

  it('期間内だけ使える', () => {
    const coupon = { useFrom: '2026-12-20', useUntil: '2027-01-10' };
    expect(isFreeCouponUseAllowedOn(coupon, '2026-12-25')).toBe(true);
    expect(isFreeCouponUseAllowedOn(coupon, '2026-12-01')).toBe(false);
    expect(isFreeCouponUseAllowedOn(coupon, '2027-02-01')).toBe(false);
  });
});

describe('協賛（広告専用）アカウントのガード', () => {
  // 種別ガードは Firestore やプロジェクト取得より前に効くため、
  // db は使われない（null を渡してそれを担保する）。
  const noDb = null as unknown as Firestore;
  const advertiser: EventExhibitor = {
    id: 'sponsor-1',
    name: '協賛企業',
    email: 'sponsor@example.com',
    address: null,
    hasAccessCode: true,
    lang: 'ja',
    kind: 'advertiser',
    source: 'admin',
    delistedAt: null,
    closedAt: null,
    stampCode: null,
    checkpointNumber: null,
    stampMethods: [],
    gpsCheck: false,
    velocityCheck: false,
    couponPaid: false,
    chatComment: '',
    chatIconUrl: null,
    lpPage: null,
    pageStyle: 'basic',
  };

  it('協賛アカウントはスタンプを押せない（403）', async () => {
    const result = await grantStamp(noDb, {
      eventId: 'event-1',
      exhibitor: advertiser,
      memberId: 'member-a',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });

  it('協賛アカウントは無料クーポンを消し込めない（403）', async () => {
    const result = await redeemFreeCoupon(noDb, {
      eventId: 'event-1',
      exhibitor: advertiser,
      freeCouponId: 'fc-1',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });
});

describe('redeemFreeCoupon: 特典の使用期間', () => {
  function seedFreeCoupon(
    store: Map<string, DocData>,
    data: DocData,
  ) {
    store.set(`events/${GRANT_EVENT_ID}/freeCoupons/fc-1`, {
      memberId: 'member-a',
      kind: 'stamp',
      round: 1,
      rewardType: 'benefit',
      benefitText: '特典',
      status: 'active',
      ...data,
    });
  }

  it('使用期間を過ぎた特典クーポンは消込できない（409）', async () => {
    const { db, store } = createStampFakeDb();
    seedFreeCoupon(store, { useFrom: '2020-01-01', useUntil: '2020-12-31' });
    const result = await redeemFreeCoupon(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({}),
      freeCouponId: 'fc-1',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(409);
      expect(result.error).toContain('使用期間外');
    }
    expect(
      store.get(`events/${GRANT_EVENT_ID}/freeCoupons/fc-1`)?.status,
    ).toBe('active');
  });

  it('使用期間が始まっていない特典クーポンは消込できない（409）', async () => {
    const { db, store } = createStampFakeDb();
    seedFreeCoupon(store, { useFrom: '2999-01-01', useUntil: null });
    const result = await redeemFreeCoupon(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({}),
      freeCouponId: 'fc-1',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(409);
  });

  it('使用期間内（制限なし含む）は消込できる', async () => {
    const { db, store } = createStampFakeDb();
    seedFreeCoupon(store, { useFrom: '2020-01-01', useUntil: '2999-12-31' });
    const result = await redeemFreeCoupon(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({}),
      freeCouponId: 'fc-1',
    });
    expect(result.ok).toBe(true);
    expect(
      store.get(`events/${GRANT_EVENT_ID}/freeCoupons/fc-1`)?.status,
    ).toBe('used');
  });

  it('使用期間の項目が無い旧クーポンは制限なしとして消込できる', async () => {
    const { db, store } = createStampFakeDb();
    seedFreeCoupon(store, {});
    const result = await redeemFreeCoupon(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({}),
      freeCouponId: 'fc-1',
    });
    expect(result.ok).toBe(true);
  });
});

describe('parseStampMethod（付与方式の読み取り）', () => {
  it('新しい方式はそのまま読む', () => {
    expect(parseStampMethod('placed-qr')).toBe('placed-qr');
    expect(parseStampMethod('shop-qr')).toBe('shop-qr');
  });
  it('未設定・未知の値は従来方式に倒す（後方互換）', () => {
    expect(parseStampMethod(undefined)).toBe('shop-qr');
    expect(parseStampMethod(null)).toBe('shop-qr');
    expect(parseStampMethod('unknown')).toBe('shop-qr');
    // GPS 方式があった時期の記録も壊れず従来方式として読む
    expect(parseStampMethod('gps')).toBe('shop-qr');
  });
});

describe('evaluateSequentialStamp（順番モードの判定）', () => {
  const checkpoints = [
    { exhibitorId: 'cp-1', checkpointNumber: 1 },
    { exhibitorId: 'cp-2', checkpointNumber: 2 },
    { exhibitorId: 'cp-3', checkpointNumber: 3 },
    { exhibitorId: 'cp-x', checkpointNumber: null },
  ];
  it('正順なら押せる（次は未取得の最小番号）', () => {
    expect(
      evaluateSequentialStamp({
        checkpoints,
        stampedExhibitorIds: new Set(),
        targetExhibitorId: 'cp-1',
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateSequentialStamp({
        checkpoints,
        stampedExhibitorIds: new Set(['cp-1']),
        targetExhibitorId: 'cp-2',
      }),
    ).toEqual({ allowed: true });
  });
  it('飛ばすと拒否し、次の番号を返す', () => {
    expect(
      evaluateSequentialStamp({
        checkpoints,
        stampedExhibitorIds: new Set(),
        targetExhibitorId: 'cp-2',
      }),
    ).toEqual({ allowed: false, reason: 'not-next', nextNumber: 1 });
    expect(
      evaluateSequentialStamp({
        checkpoints,
        stampedExhibitorIds: new Set(['cp-1']),
        targetExhibitorId: 'cp-3',
      }),
    ).toEqual({ allowed: false, reason: 'not-next', nextNumber: 2 });
  });
  it('番号のないチェックポイントは対象外', () => {
    expect(
      evaluateSequentialStamp({
        checkpoints,
        stampedExhibitorIds: new Set(['cp-1']),
        targetExhibitorId: 'cp-x',
      }),
    ).toEqual({ allowed: false, reason: 'no-number', nextNumber: 2 });
  });
});

// ─── フェイク Firestore（grantStamp 系の統合テスト用） ───

type DocData = Record<string, unknown>;
const GRANT_EVENT_ID = 'event-1';

function createStampFakeDb() {
  const store = new Map<string, DocData>();
  let autoId = 0;
  const copy = (data: DocData): DocData => ({ ...data });

  function docRef(path: string): Record<string, unknown> {
    const id = path.split('/').pop()!;
    return {
      id,
      path,
      get: async () => {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          id,
          data: () => (data ? copy(data) : undefined),
        };
      },
      set: async (data: DocData) => {
        store.set(path, copy(data));
      },
      update: async (data: DocData) => {
        const current = store.get(path);
        if (!current) throw new Error(`更新対象がありません: ${path}`);
        store.set(path, { ...current, ...copy(data) });
      },
      collection: (name: string) => collectionRef(`${path}/${name}`),
    };
  }

  function collectionRef(path: string): Record<string, unknown> {
    const filters: Array<[string, unknown]> = [];
    const self: Record<string, unknown> = {
      doc: (id?: string) => docRef(`${path}/${id ?? `auto-${++autoId}`}`),
      where: (field: string, _op: string, value: unknown) => {
        filters.push([field, value]);
        return self;
      },
      limit: (_n: number) => self,
      get: async () => {
        const docs: Array<Record<string, unknown>> = [];
        for (const [docPath, data] of store.entries()) {
          if (!docPath.startsWith(`${path}/`)) continue;
          const rest = docPath.slice(path.length + 1);
          if (rest.includes('/')) continue;
          if (filters.every(([field, value]) => data[field] === value)) {
            docs.push({
              id: rest,
              data: () => copy(data),
              ref: docRef(docPath),
            });
          }
        }
        return { docs, empty: docs.length === 0 };
      },
    };
    return self;
  }

  const db = {
    collection: (name: string) => collectionRef(name),
    runTransaction: async (
      fn: (tx: {
        get: (ref: never) => Promise<unknown>;
        set: (ref: never, data: DocData) => Promise<void>;
        update: (ref: never, data: DocData) => Promise<void>;
      }) => Promise<unknown>,
    ) =>
      fn({
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        set: (ref: { set: (data: DocData) => Promise<void> }, data: DocData) =>
          ref.set(data),
        update: (
          ref: { update: (data: DocData) => Promise<void> },
          data: DocData,
        ) => ref.update(data),
      }),
  };
  return { db: db as unknown as Firestore, store };
}

function liveEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: GRANT_EVENT_ID,
    status: 'live',
    stampGoalCount: 5,
    stampRewardType: 'free-dish',
    stampBenefitText: '',
    sequentialStamps: false,
    ...overrides,
  };
}

function fakeExhibitor(overrides: Partial<EventExhibitor>): EventExhibitor {
  return {
    id: 'shop-a',
    name: '店A',
    email: 'a@example.com',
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
    couponPaid: false,
        chatComment: '',
    chatIconUrl: null,
    lpPage: null,
    pageStyle: 'basic',
...overrides,
  };
}

function seedExhibitorDoc(
  store: Map<string, DocData>,
  id: string,
  data: DocData,
) {
  store.set(`events/${GRANT_EVENT_ID}/exhibitors/${id}`, data);
}

function seedSubscriber(store: Map<string, DocData>, memberId: string) {
  store.set(`events/${GRANT_EVENT_ID}/subscribers/${memberId}`, {});
}

const CODE_A = 'AAAAAAAAAAAAAAAAAAAA';
const CODE_B = 'BBBBBBBBBBBBBBBBBBBB';

beforeEach(() => {
  storeMocks.getEvent.mockReset();
  storeMocks.getEvent.mockResolvedValue(liveEvent());
});

describe('grantStamp: 認証方法の実施', () => {
  it('店読みが無効なチェックポイントでは店読みを拒否する（403）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({ stampMethods: ['placed'] }),
      memberId: 'member-a',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });

  it('置きQRが無効なスポットでは置きQRを拒否する（403）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: 'スポットB',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['staff'],
    });
    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });
});

describe('スポットのスタンプ合算（置きQR）', () => {
  it('スポットのスタンプもお店と同じカード・目標に数え、達成で発行される', async () => {
    storeMocks.getEvent.mockResolvedValue(liveEvent({ stampGoalCount: 2 }));
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      checkpointNumber: 2,
    });
    seedExhibitorDoc(store, 'shop-a', {
      name: '店A',
      kind: 'shop',
      stampCode: CODE_A,
      stampMethods: ['staff', 'placed'],
      checkpointNumber: 1,
    });

    const first = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.countInRound).toBe(1);
      expect(first.completed).toBe(false);
      expect(first.exhibitorName).toBe('展望台');
    }

    const second = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_A,
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.countInRound).toBe(2);
      expect(second.completed).toBe(true);
      expect(second.freeCouponId).toBeTruthy();
    }

    const card = await getStampCard(db, GRANT_EVENT_ID, 'member-a');
    expect(card).not.toBeNull();
    // 達成で次周に進んでいるため、今の周のスタンプは 0。無料クーポンが
    // 1枚発行されていることで合算・達成を確認する。
    expect(card?.freeCoupons).toHaveLength(1);
  });

  it('カードのスタンプにスポットの種別と番号が付く', async () => {
    storeMocks.getEvent.mockResolvedValue(liveEvent({ stampGoalCount: 5 }));
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      checkpointNumber: 2,
    });
    await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    const card = await getStampCard(db, GRANT_EVENT_ID, 'member-a');
    expect(card?.stamps).toHaveLength(1);
    expect(card?.stamps[0].exhibitorKind).toBe('spot');
    expect(card?.stamps[0].checkpointNumber).toBe(2);
  });
});

describe('grantStamp: 順番モードの実施', () => {
  function seedSequential(store: Map<string, DocData>) {
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'cp-1', {
      name: '1番の店',
      kind: 'shop',
      stampCode: null,
      stampMethods: ['staff'],
      checkpointNumber: 1,
    });
    seedExhibitorDoc(store, 'cp-2', {
      name: '2番のスポット',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      checkpointNumber: 2,
    });
    seedExhibitorDoc(store, 'cp-3', {
      name: '3番の店',
      kind: 'shop',
      stampCode: null,
      stampMethods: ['staff'],
      checkpointNumber: 3,
    });
    seedExhibitorDoc(store, 'cp-x', {
      name: '番号なしの店',
      kind: 'shop',
      stampCode: null,
      stampMethods: ['staff'],
      checkpointNumber: null,
    });
  }

  it('正順は押せて、飛ばしは次の番号つきで拒否、番号なしは対象外', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({ sequentialStamps: true }),
    );
    const { db, store } = createStampFakeDb();
    seedSequential(store);
    const cp1 = fakeExhibitor({ id: 'cp-1', checkpointNumber: 1 });
    const cp3 = fakeExhibitor({ id: 'cp-3', checkpointNumber: 3 });
    const cpX = fakeExhibitor({ id: 'cp-x', checkpointNumber: null });

    const first = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: cp1,
      memberId: 'member-a',
    });
    expect(first.ok).toBe(true);

    const skipped = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: cp3,
      memberId: 'member-a',
    });
    expect(skipped.ok).toBe(false);
    if (!skipped.ok) {
      expect(skipped.status).toBe(409);
      expect(skipped.nextCheckpointNumber).toBe(2);
      expect(skipped.error).toContain('次は2番');
    }

    const second = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(second.ok).toBe(true);

    const noNumber = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: cpX,
      memberId: 'member-a',
    });
    expect(noNumber.ok).toBe(false);
    if (!noNumber.ok) expect(noNumber.status).toBe(403);

    const third = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: cp3,
      memberId: 'member-a',
    });
    expect(third.ok).toBe(true);
  });

  it('順番モードがオフなら番号と違う順番でも押せる', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({ sequentialStamps: false }),
    );
    const { db, store } = createStampFakeDb();
    seedSequential(store);
    const cp3 = fakeExhibitor({ id: 'cp-3', checkpointNumber: 3 });
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: cp3,
      memberId: 'member-a',
    });
    expect(result.ok).toBe(true);
  });
});

describe('grantStamp: 途中の特典（マイルストーン）', () => {
  function freeCouponDocs(store: Map<string, DocData>) {
    return [...store.entries()]
      .filter(([path]) =>
        path.startsWith(`events/${GRANT_EVENT_ID}/freeCoupons/`),
      )
      .map(([, data]) => data);
  }

  function grant(db: Firestore, shopId: string) {
    return grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({ id: shopId, name: shopId }),
      memberId: 'member-a',
    });
  }

  it('到達した時点で特典が発行される（達成特典とは別枠・印つき）', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 5,
        stampMilestones: [
          { count: 2, rewardType: 'free-dish', benefitText: '' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');

    const first = await grant(db, 'shop-a');
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.milestoneFreeCouponIds).toEqual([]);

    const second = await grant(db, 'shop-b');
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.completed).toBe(false);
      expect(second.freeCouponId).toBeNull();
      expect(second.milestoneFreeCouponIds).toHaveLength(1);
    }
    const coupons = freeCouponDocs(store);
    expect(coupons).toHaveLength(1);
    expect(coupons[0].milestoneCount).toBe(2);
    expect(coupons[0].kind).toBe('stamp');
    expect(coupons[0].round).toBe(1);
    expect(coupons[0].rewardType).toBe('free-dish');
    expect(coupons[0].status).toBe('active');
  });

  it('同じラウンドでは二重発行しない（到達後も押すたびに判定して冪等）', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 5,
        stampMilestones: [
          { count: 2, rewardType: 'free-dish', benefitText: '' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    await grant(db, 'shop-a');
    await grant(db, 'shop-b');
    const third = await grant(db, 'shop-c');
    expect(third.ok).toBe(true);
    if (third.ok) expect(third.milestoneFreeCouponIds).toEqual([]);
    expect(freeCouponDocs(store)).toHaveLength(1);
  });

  it('次のラウンドでは再び発行される', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 2,
        stampMilestones: [
          { count: 1, rewardType: 'free-dish', benefitText: '' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    // 1周目: 1個目でマイルストーン、2個目で達成
    await grant(db, 'shop-a');
    const complete = await grant(db, 'shop-b');
    expect(complete.ok).toBe(true);
    if (complete.ok) expect(complete.completed).toBe(true);
    // 2周目: 1個目でマイルストーンが再発行される
    const nextRound = await grant(db, 'shop-a');
    expect(nextRound.ok).toBe(true);
    if (nextRound.ok) {
      expect(nextRound.round).toBe(2);
      expect(nextRound.milestoneFreeCouponIds).toHaveLength(1);
    }
    const milestoneCoupons = freeCouponDocs(store).filter(
      (data) => data.milestoneCount === 1,
    );
    expect(milestoneCoupons.map((data) => data.round).sort()).toEqual([1, 2]);
  });

  it('複数の特典がそれぞれの個数で発行される', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 5,
        stampMilestones: [
          { count: 1, rewardType: 'free-dish', benefitText: '' },
          { count: 3, rewardType: 'benefit', benefitText: '特製グッズ' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const first = await grant(db, 'shop-a');
    if (first.ok) expect(first.milestoneFreeCouponIds).toHaveLength(1);
    const second = await grant(db, 'shop-b');
    if (second.ok) expect(second.milestoneFreeCouponIds).toEqual([]);
    const third = await grant(db, 'shop-c');
    if (third.ok) expect(third.milestoneFreeCouponIds).toHaveLength(1);
    const coupons = freeCouponDocs(store);
    expect(coupons).toHaveLength(2);
    const benefitCoupon = coupons.find((data) => data.milestoneCount === 3);
    // benefit は発行時点のスナップショット（種類と内容）が写る
    expect(benefitCoupon?.rewardType).toBe('benefit');
    expect(benefitCoupon?.benefitText).toBe('特製グッズ');
  });

  it('達成と同じ個数の特典は、達成クーポンと両方発行される', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 2,
        stampMilestones: [
          { count: 2, rewardType: 'free-dish', benefitText: '' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    await grant(db, 'shop-a');
    const complete = await grant(db, 'shop-b');
    expect(complete.ok).toBe(true);
    if (complete.ok) {
      expect(complete.completed).toBe(true);
      expect(complete.freeCouponId).toBeTruthy();
      expect(complete.milestoneFreeCouponIds).toHaveLength(1);
    }
    const coupons = freeCouponDocs(store);
    expect(coupons).toHaveLength(2);
    expect(
      coupons.filter((data) => data.milestoneCount === 2),
    ).toHaveLength(1);
    expect(
      coupons.filter((data) => typeof data.milestoneCount !== 'number'),
    ).toHaveLength(1);
  });

  it('カードに特典設定と発行済みクーポンの印が載る', async () => {
    storeMocks.getEvent.mockResolvedValue(
      liveEvent({
        stampGoalCount: 5,
        stampMilestones: [
          { count: 2, rewardType: 'free-dish', benefitText: '' },
          { count: 4, rewardType: 'benefit', benefitText: 'ドリンク1杯' },
        ],
      }),
    );
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    await grant(db, 'shop-a');
    await grant(db, 'shop-b');
    const card = await getStampCard(db, GRANT_EVENT_ID, 'member-a');
    expect(card?.milestones).toEqual([
      { count: 2, rewardType: 'free-dish', benefitText: '', useFrom: null, useUntil: null },
      { count: 4, rewardType: 'benefit', benefitText: 'ドリンク1杯', useFrom: null, useUntil: null },
    ]);
    expect(card?.freeCoupons).toHaveLength(1);
    expect(card?.freeCoupons[0].milestoneCount).toBe(2);
  });
});

describe('parseStampMethod（回転QRの追加）', () => {
  it('rotating はそのまま読む', () => {
    expect(parseStampMethod('rotating')).toBe('rotating');
  });
});

describe('grantStamp: 回転QRの方法実施', () => {
  it('rotating が無効なチェックポイントでは回転QRを拒否する（403）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({ stampMethods: ['staff', 'placed'] }),
      memberId: 'member-a',
      method: 'rotating',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });

  it('rotating が有効なら押せる', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({ stampMethods: ['rotating'] }),
      memberId: 'member-a',
      method: 'rotating',
    });
    expect(result.ok).toBe(true);
  });
});

describe('grantStamp: GPSエリアチェックの実施', () => {
  it('gpsCheck が有効な置きQRで、範囲内の申告が無ければ拒否する（403・コードつき）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({
        stampMethods: ['placed'],
        gpsCheck: true,
      }),
      memberId: 'member-a',
      method: 'placed-qr',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.code).toBe('gps-check-failed');
    }
  });

  it('範囲内の申告があれば押せる', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({
        stampMethods: ['placed'],
        gpsCheck: true,
      }),
      memberId: 'member-a',
      method: 'placed-qr',
      withinRange: true,
    });
    expect(result.ok).toBe(true);
  });

  it('店読み取りにはGPSチェックを適用しない（申告なしでも押せる）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({
        stampMethods: ['staff'],
        gpsCheck: true,
      }),
      memberId: 'member-a',
    });
    expect(result.ok).toBe(true);
  });

  it('置きQR経路でも、スポットの gpsCheck が効く', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      gpsCheck: true,
    });
    const denied = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('gps-check-failed');

    const allowed = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
      withinRange: true,
    });
    expect(allowed.ok).toBe(true);
  });

  it('事前情報: gpsCheck が有効なときだけ座標が返る', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      gpsCheck: true,
      profile: { location: { lat: 35.5, lng: 138.5 } },
    });
    const withCheck = await getPlacedQrCheckpointInfo(db, {
      eventId: GRANT_EVENT_ID,
      stampCode: CODE_B,
    });
    expect(withCheck.ok).toBe(true);
    if (withCheck.ok) {
      expect(withCheck.info.gpsCheck).toBe(true);
      expect(withCheck.info.location).toEqual({ lat: 35.5, lng: 138.5 });
    }

    seedExhibitorDoc(store, 'spot-c', {
      name: '広場',
      kind: 'spot',
      stampCode: 'CCCCCCCCCCCCCCCCCCCC',
      stampMethods: ['placed'],
      gpsCheck: false,
      profile: { location: { lat: 35.5, lng: 138.5 } },
    });
    const withoutCheck = await getPlacedQrCheckpointInfo(db, {
      eventId: GRANT_EVENT_ID,
      stampCode: 'CCCCCCCCCCCCCCCCCCCC',
    });
    expect(withoutCheck.ok).toBe(true);
    if (withoutCheck.ok) {
      expect(withoutCheck.info.gpsCheck).toBe(false);
      expect(withoutCheck.info.location).toBeNull();
    }
  });
});

describe('evaluateStampVelocity（移動速度チェックの判定）', () => {
  const here = { lat: 35, lng: 138 };
  const far = { lat: 36, lng: 138 }; // 約111km

  it('あり得ない速さ（111kmを10秒）は拒否', () => {
    expect(
      evaluateStampVelocity({
        previousLocation: far,
        previousAtMs: 1_000_000,
        currentLocation: here,
        nowMs: 1_010_000,
      }),
    ).toEqual({ allowed: false });
  });

  it('通常の移動（111kmを2時間）は通す', () => {
    expect(
      evaluateStampVelocity({
        previousLocation: far,
        previousAtMs: 1_000_000,
        currentLocation: here,
        nowMs: 1_000_000 + 2 * 3_600_000,
      }),
    ).toEqual({ allowed: true });
  });

  it('座標が無い・前回が無い場合は判定せず通す', () => {
    expect(
      evaluateStampVelocity({
        previousLocation: null,
        previousAtMs: 1_000_000,
        currentLocation: here,
        nowMs: 1_010_000,
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateStampVelocity({
        previousLocation: far,
        previousAtMs: null,
        currentLocation: here,
        nowMs: 1_010_000,
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateStampVelocity({
        previousLocation: far,
        previousAtMs: 1_000_000,
        currentLocation: null,
        nowMs: 1_010_000,
      }),
    ).toEqual({ allowed: true });
  });

  it('同時刻でも実質同じ場所なら通す', () => {
    expect(
      evaluateStampVelocity({
        previousLocation: here,
        previousAtMs: 1_000_000,
        currentLocation: { lat: 35.0001, lng: 138 },
        nowMs: 1_000_000,
      }),
    ).toEqual({ allowed: true });
  });
});

describe('grantedAtMillis', () => {
  it('Timestamp・Date・数値・文字列を解釈する', () => {
    const date = new Date('2026-11-25T10:00:00.000Z');
    expect(grantedAtMillis({ toDate: () => date })).toBe(date.getTime());
    expect(grantedAtMillis(date)).toBe(date.getTime());
    expect(grantedAtMillis(12345)).toBe(12345);
    expect(grantedAtMillis('2026-11-25T10:00:00.000Z')).toBe(date.getTime());
    expect(grantedAtMillis(undefined)).toBeNull();
    expect(grantedAtMillis('not-a-date')).toBeNull();
    expect(grantedAtMillis({})).toBeNull();
  });
});

describe('grantStamp: 移動速度チェックの実施', () => {
  function seedPreviousStamp(
    store: Map<string, DocData>,
    exhibitorId: string,
    atMs: number,
  ) {
    store.set(`events/${GRANT_EVENT_ID}/stamps/member-a_1_${exhibitorId}`, {
      memberId: 'member-a',
      exhibitorId,
      round: 1,
      grantedDateJst: '2026-11-25',
      grantedAt: { toDate: () => new Date(atMs) },
    });
  }

  function seedCurrentSpot(store: Map<string, DocData>) {
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      velocityCheck: true,
      profile: { location: { lat: 35, lng: 138 } },
    });
  }

  it('あり得ない移動（約111kmを10秒）は拒否する（403・コードつき）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedCurrentSpot(store);
    seedExhibitorDoc(store, 'shop-x', {
      name: '遠い店',
      kind: 'shop',
      profile: { location: { lat: 36, lng: 138 } },
    });
    // 付与は実時刻で行われるため、前回は「10秒前」に置く
    seedPreviousStamp(store, 'shop-x', Date.now() - 10_000);

    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('too-fast');
  });

  it('通常の移動（約11kmを1時間）は通す', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedCurrentSpot(store);
    seedExhibitorDoc(store, 'shop-x', {
      name: '近くの店',
      kind: 'shop',
      profile: { location: { lat: 35.1, lng: 138 } },
    });
    seedPreviousStamp(store, 'shop-x', Date.now() - 3_600_000);

    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(true);
  });

  it('前回のチェックポイントに座標が無ければ通す', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedCurrentSpot(store);
    seedExhibitorDoc(store, 'shop-x', { name: '座標なしの店', kind: 'shop' });
    seedPreviousStamp(store, 'shop-x', Date.now() - 1000);

    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(true);
  });

  it('前回スタンプが無ければ通す', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedCurrentSpot(store);
    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(true);
  });

  it('店読み取り（staff）には速度チェックを適用しない', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'shop-a', {
      name: '店A',
      kind: 'shop',
      stampMethods: ['staff'],
      velocityCheck: true,
      profile: { location: { lat: 35, lng: 138 } },
    });
    seedExhibitorDoc(store, 'shop-x', {
      name: '遠い店',
      kind: 'shop',
      profile: { location: { lat: 36, lng: 138 } },
    });
    seedPreviousStamp(store, 'shop-x', Date.now() - 1000);

    const result = await grantStamp(db, {
      eventId: GRANT_EVENT_ID,
      exhibitor: fakeExhibitor({
        id: 'shop-a',
        stampMethods: ['staff'],
        velocityCheck: true,
      }),
      memberId: 'member-a',
    });
    expect(result.ok).toBe(true);
  });

  it('velocityCheck が無効なら、あり得ない移動でも通す', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedExhibitorDoc(store, 'spot-b', {
      name: '展望台',
      kind: 'spot',
      stampCode: CODE_B,
      stampMethods: ['placed'],
      velocityCheck: false,
      profile: { location: { lat: 35, lng: 138 } },
    });
    seedExhibitorDoc(store, 'shop-x', {
      name: '遠い店',
      kind: 'shop',
      profile: { location: { lat: 36, lng: 138 } },
    });
    seedPreviousStamp(store, 'shop-x', Date.now() - 1000);

    const result = await grantStampByPlacedQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      stampCode: CODE_B,
    });
    expect(result.ok).toBe(true);
  });
});

describe('回転QRの付与（grantStampByRotatingQr）', () => {
  const SECRET = 'rotating-test-secret';
  const NOW = new Date('2026-11-25T10:00:00.000Z');

  function seedRotatingSpot(
    store: Map<string, DocData>,
    overrides: DocData = {},
  ) {
    seedExhibitorDoc(store, 'spot-r', {
      name: '回転スポット',
      kind: 'spot',
      stampMethods: ['rotating'],
      rotatingSecret: SECRET,
      ...overrides,
    });
  }

  function codeAt(offsetWindows: number): string {
    return buildRotatingCode(
      SECRET,
      GRANT_EVENT_ID,
      'spot-r',
      rotatingWindowIndex(NOW.getTime()) + offsetWindows,
    );
  }

  it('現在のコードで押せて、方式 rotating で記録される', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store);
    const result = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(0),
      now: NOW,
    });
    expect(result.ok).toBe(true);
    const stampDoc = store.get(
      `events/${GRANT_EVENT_ID}/stamps/member-a_1_spot-r`,
    );
    expect(stampDoc?.method).toBe('rotating');
  });

  it('1つ前のコードでも押せる', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store);
    const result = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(-1),
      now: NOW,
    });
    expect(result.ok).toBe(true);
  });

  it('2つ前のコードは期限切れで拒否する（400）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store);
    const result = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(-2),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
  });

  it('改ざんしたコードは拒否する（400）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store);
    const valid = codeAt(0);
    const tampered = valid.slice(0, -2) + (valid.endsWith('AA') ? 'BB' : 'AA');
    const result = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: tampered,
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(400);
  });

  it('rotating が無効なチェックポイントでは拒否する（403）', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store, { stampMethods: ['placed'] });
    const result = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(0),
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(403);
  });

  it('gpsCheck が有効なら回転QRでも申告が必要で、事前情報に座標が返る', async () => {
    const { db, store } = createStampFakeDb();
    seedSubscriber(store, 'member-a');
    seedRotatingSpot(store, {
      gpsCheck: true,
      profile: { location: { lat: 35.5, lng: 138.5 } },
    });
    const info = await getRotatingCheckpointInfo(db, {
      eventId: GRANT_EVENT_ID,
      token: codeAt(0),
      now: NOW,
    });
    expect(info.ok).toBe(true);
    if (info.ok) {
      expect(info.info.gpsCheck).toBe(true);
      expect(info.info.location).toEqual({ lat: 35.5, lng: 138.5 });
    }

    const denied = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(0),
      now: NOW,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('gps-check-failed');

    const allowed = await grantStampByRotatingQr(db, {
      eventId: GRANT_EVENT_ID,
      memberId: 'member-a',
      token: codeAt(0),
      withinRange: true,
      now: NOW,
    });
    expect(allowed.ok).toBe(true);
  });
});
