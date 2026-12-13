// app/api/events/[eventId]/shop-coupons/[couponId]/route.test.ts
// 参加店の自店クーポン編集・削除 API: 他店のクーポンは 404、
// 取得記録がある削除は 409 になることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventExhibitor: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventExhibitor: mocks.requireEventExhibitor,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
  deleteCoupon: mocks.deleteCoupon,
}));

import { DELETE, PATCH } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

const ownCoupon = {
  id: COUPON_ID,
  exhibitorId: 'shop-1',
  exhibitorName: '店A',
  title: 'クーポン1',
  description: '',
  keywords: [],
  active: true,
  issuedBy: 'shop',
  paymentPending: false,
  feeAmount: null,
  approvalStatus: 'approved',
};

function params() {
  return { params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }) };
}

function callPatch(body: Record<string, unknown>) {
  return PATCH(
    new Request(
      `http://localhost/api/events/${EVENT_ID}/shop-coupons/${COUPON_ID}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      },
    ),
    params(),
  );
}

function callDelete() {
  return DELETE(
    new Request(
      `http://localhost/api/events/${EVENT_ID}/shop-coupons/${COUPON_ID}`,
      { method: 'DELETE' },
    ),
    params(),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventExhibitor.mockResolvedValue({
    event: { id: EVENT_ID },
    exhibitor: { id: 'shop-1', kind: 'shop', couponPaid: true },
  });
  mocks.getCoupon.mockResolvedValue({ ...ownCoupon });
  mocks.updateCoupon.mockResolvedValue({ ...ownCoupon, title: '新しい題' });
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: { ...ownCoupon } });
});

describe('PATCH（編集）', () => {
  it('自店クーポンは編集できる（承認状態は変わらない）', async () => {
    const res = await callPatch({ title: '新しい題' });
    expect(res.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID, {
      title: '新しい題',
      description: undefined,
      keywords: undefined,
      claimFrom: undefined,
      claimUntil: undefined,
      useFrom: undefined,
      useUntil: undefined,
    });
    const body = await res.json();
    expect(body.coupon.approvalStatus).toBe('approved');
  });

  it('取得期間と使用期間も編集できる（null で制限なしに戻せる）', async () => {
    const res = await callPatch({
      claimFrom: '2026-12-01',
      claimUntil: null,
      useFrom: '2027-01-01',
      useUntil: '2027-01-31',
    });
    expect(res.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      COUPON_ID,
      expect.objectContaining({
        claimFrom: '2026-12-01',
        claimUntil: null,
        useFrom: '2027-01-01',
        useUntil: '2027-01-31',
      }),
    );
  });

  it('他店のクーポンは 404 で編集できない', async () => {
    mocks.getCoupon.mockResolvedValue({ ...ownCoupon, exhibitorId: 'shop-2' });
    const res = await callPatch({ title: '新しい題' });
    expect(res.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('タイトルを空にはできない', async () => {
    const res = await callPatch({ title: '  ' });
    expect(res.status).toBe(400);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('協賛アカウントは 403', async () => {
    mocks.requireEventExhibitor.mockResolvedValue({
      event: { id: EVENT_ID },
      exhibitor: { id: 'ad-1', kind: 'advertiser', couponPaid: false },
    });
    const res = await callPatch({ title: '新しい題' });
    expect(res.status).toBe(403);
  });
});

describe('DELETE（削除）', () => {
  it('自店クーポンは削除できる', async () => {
    const res = await callDelete();
    expect(res.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
  });

  it('他店のクーポンは 404 で削除できない', async () => {
    mocks.getCoupon.mockResolvedValue({ ...ownCoupon, exhibitorId: 'shop-2' });
    const res = await callDelete();
    expect(res.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('取得記録があるクーポンの削除は 409', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: { ...ownCoupon },
      claimedCount: 3,
      redeemedCount: 1,
    });
    const res = await callDelete();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.claimedCount).toBe(3);
  });
});
