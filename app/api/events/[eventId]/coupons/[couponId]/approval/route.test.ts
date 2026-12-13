// app/api/events/[eventId]/coupons/[couponId]/approval/route.test.ts
// 管理人の承認・却下 API: 支払い待ち・未入金の承認は 409、
// 却下は削除（取得記録があれば 409）になることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getCoupon: vi.fn(),
  getExhibitor: vi.fn(),
  setCouponApproval: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...original,
    getCoupon: mocks.getCoupon,
    getExhibitor: mocks.getExhibitor,
    setCouponApproval: mocks.setCouponApproval,
    deleteCoupon: mocks.deleteCoupon,
  };
});

import { POST } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

const pendingCoupon = {
  id: COUPON_ID,
  exhibitorId: 'shop-1',
  exhibitorName: '店A',
  title: 'クーポン1',
  description: '',
  keywords: [],
  active: false,
  issuedBy: 'shop',
  paymentPending: false,
  feeAmount: null,
  approvalStatus: 'pending',
};

function callPost(decision: string) {
  return POST(
    new Request(
      `http://localhost/api/events/${EVENT_ID}/coupons/${COUPON_ID}/approval`,
      {
        method: 'POST',
        body: JSON.stringify({ decision }),
        headers: { 'Content-Type': 'application/json' },
      },
    ),
    { params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }) },
  );
}

function setMode(mode: 'immediate' | 'approval' | 'paid') {
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID, couponSettings: { enabled: true, mode } },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setMode('approval');
  mocks.getCoupon.mockResolvedValue({ ...pendingCoupon });
  mocks.getExhibitor.mockResolvedValue({ id: 'shop-1', couponPaid: false });
  mocks.setCouponApproval.mockResolvedValue({
    ...pendingCoupon,
    approvalStatus: 'approved',
    active: true,
  });
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: { ...pendingCoupon } });
});

describe('承認（approved）', () => {
  it('承認制で支払い待ちでなければ承認できる', async () => {
    const res = await callPost('approved');
    expect(res.status).toBe(200);
    expect(mocks.setCouponApproval).toHaveBeenCalledWith(
      EVENT_ID,
      COUPON_ID,
      'approved',
    );
  });

  it('発行手数料の支払い待ちは 409 で承認できない', async () => {
    mocks.getCoupon.mockResolvedValue({
      ...pendingCoupon,
      paymentPending: true,
      feeAmount: 500,
    });
    const res = await callPost('approved');
    expect(res.status).toBe(409);
    expect(mocks.setCouponApproval).not.toHaveBeenCalled();
  });

  it('方式「課金」で未入金は 409 で承認できない', async () => {
    setMode('paid');
    const res = await callPost('approved');
    expect(res.status).toBe(409);
    expect(mocks.setCouponApproval).not.toHaveBeenCalled();
  });

  it('方式「課金」でもクーポン可なら承認できる', async () => {
    setMode('paid');
    mocks.getExhibitor.mockResolvedValue({ id: 'shop-1', couponPaid: true });
    const res = await callPost('approved');
    expect(res.status).toBe(200);
    expect(mocks.setCouponApproval).toHaveBeenCalled();
  });

  it('クーポンが無ければ 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const res = await callPost('approved');
    expect(res.status).toBe(404);
  });
});

describe('却下（rejected）', () => {
  it('却下はクーポンを削除する', async () => {
    const res = await callPost('rejected');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.deleted).toBe(true);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
    expect(mocks.setCouponApproval).not.toHaveBeenCalled();
  });

  it('取得記録があるクーポンの却下は 409', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: { ...pendingCoupon },
      claimedCount: 2,
      redeemedCount: 1,
    });
    const res = await callPost('rejected');
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.claimedCount).toBe(2);
  });
});
