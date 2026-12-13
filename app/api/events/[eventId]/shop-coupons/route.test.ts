// app/api/events/[eventId]/shop-coupons/route.test.ts
// 参加店のクーポン投稿 API: クーポン投稿設定（全体オンオフ・投稿方式）で
// 投稿可否と承認待ちが決まること、GET が設定とクーポン可を返すことを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventExhibitor: vi.fn(),
  createCoupon: vi.fn(),
  listCoupons: vi.fn(),
  isShopListedForCharges: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: { __db: true } }));
vi.mock('@/lib/event-auth', () => ({
  requireEventExhibitor: mocks.requireEventExhibitor,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...original,
    createCoupon: mocks.createCoupon,
    listCoupons: mocks.listCoupons,
  };
});
vi.mock('@/lib/event-ads', () => ({
  resolveAdAvailability: vi.fn(),
}));
vi.mock('@/lib/event-charges', () => ({
  COUPON_ISSUE_KIND: 'coupon-issue',
  chargeRequiresPayment: (fee: number) => fee > 0,
  couponIssueFeeOf: () => 0,
  isShopListedForCharges: mocks.isShopListedForCharges,
  setCouponChargeSession: vi.fn(),
  startOneTimeCharge: vi.fn(),
}));

import { GET, POST } from './route';

const EVENT_ID = 'event-1';

function setGuard(
  settings: { enabled: boolean; mode: 'immediate' | 'approval' | 'paid' },
  couponPaid: boolean,
) {
  mocks.requireEventExhibitor.mockResolvedValue({
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      couponIssuePrice: null,
      couponSettings: settings,
    },
    exhibitor: { id: 'shop-1', kind: 'shop', couponPaid },
  });
}

function callPost() {
  return POST(
    new Request(`http://localhost/api/events/${EVENT_ID}/shop-coupons`, {
      method: 'POST',
      body: JSON.stringify({ title: 'クーポン1' }),
      headers: { 'Content-Type': 'application/json' },
    }),
    { params: Promise.resolve({ eventId: EVENT_ID }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  setGuard({ enabled: true, mode: 'approval' }, false);
  mocks.isShopListedForCharges.mockResolvedValue(true);
  mocks.createCoupon.mockResolvedValue({
    id: 'coupon-1',
    title: 'クーポン1',
    paymentPending: false,
    approvalStatus: 'pending',
    active: false,
  });
  mocks.listCoupons.mockResolvedValue([]);
});

describe('POST（投稿）', () => {
  it('承認制では承認待ちで作られる', async () => {
    const res = await callPost();
    expect(res.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ issuedBy: 'shop', approvalStatus: 'pending' }),
    );
  });

  it('そのまま公開では承認済みで作られる', async () => {
    setGuard({ enabled: true, mode: 'immediate' }, false);
    const res = await callPost();
    expect(res.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ approvalStatus: 'approved' }),
    );
  });

  it('投稿オフでは 403 で作られない', async () => {
    setGuard({ enabled: false, mode: 'immediate' }, true);
    const res = await callPost();
    expect(res.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('方式「課金」で未入金は 403 で作られない', async () => {
    setGuard({ enabled: true, mode: 'paid' }, false);
    const res = await callPost();
    expect(res.status).toBe(403);
    expect(mocks.createCoupon).not.toHaveBeenCalled();
  });

  it('方式「課金」でクーポン可なら承認待ちで作られる', async () => {
    setGuard({ enabled: true, mode: 'paid' }, true);
    const res = await callPost();
    expect(res.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ approvalStatus: 'pending' }),
    );
  });

  it('取得期間と使用期間を指定して発行できる', async () => {
    const res = await POST(
      new Request(`http://localhost/api/events/${EVENT_ID}/shop-coupons`, {
        method: 'POST',
        body: JSON.stringify({
          title: 'クーポン1',
          claimFrom: '2026-12-01',
          claimUntil: '2026-12-31',
          useFrom: '2027-01-01',
          useUntil: '2027-01-31',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(res.status).toBe(201);
    expect(mocks.createCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        claimFrom: '2026-12-01',
        claimUntil: '2026-12-31',
        useFrom: '2027-01-01',
        useUntil: '2027-01-31',
      }),
    );
  });
});

describe('GET（一覧）', () => {
  it('クーポン投稿設定とクーポン可を返す', async () => {
    setGuard({ enabled: true, mode: 'paid' }, true);
    const res = await GET(
      new Request(`http://localhost/api/events/${EVENT_ID}/shop-coupons`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.couponSettings).toEqual({ enabled: true, mode: 'paid' });
    expect(body.couponPaid).toBe(true);
  });
});
