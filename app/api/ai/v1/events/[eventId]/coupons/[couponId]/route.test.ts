// app/api/ai/v1/events/[eventId]/coupons/[couponId]/route.test.ts
// AI編集のクーポン削除: 主催者の確認（confirmed: true）が無ければ
// 409 で止め、確認があれば取得記録が無いクーポンを削除できて
// 変更ログが残ること、取得記録があるクーポンは 409 になることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  deleteCoupon: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: { __db: true } }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  deleteCoupon: mocks.deleteCoupon,
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';

const EVENT_ID = 'event-1';
const COUPON_ID = 'coupon-1';

function callDelete(confirmed = true) {
  return DELETE(
    new Request(
      `http://localhost/api/ai/v1/events/${EVENT_ID}/coupons/${COUPON_ID}`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(confirmed ? { confirmed: true } : {}),
      },
    ),
    { params: Promise.resolve({ eventId: EVENT_ID, couponId: COUPON_ID }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'key-1',
    keyLabel: 'テストキー',
    event: { id: EVENT_ID },
  });
  mocks.getCoupon.mockResolvedValue({
    id: COUPON_ID,
    exhibitorId: 'shop-1',
    exhibitorName: '店A',
    title: 'クーポン1',
  });
  mocks.deleteCoupon.mockResolvedValue({
    ok: true,
    coupon: { id: COUPON_ID, exhibitorName: '店A', title: 'クーポン1' },
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE（クーポン削除）', () => {
  it('確認が無ければ 409 で対象を返し、削除しない', async () => {
    const res = await callDelete(false);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingCoupon).toMatchObject({ title: 'クーポン1' });
    expect(data.summary).toContain('削除します');
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('取得記録が無ければ削除できてログが残る', async () => {
    const res = await callDelete();
    expect(res.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, COUPON_ID);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'delete', target: `coupons/${COUPON_ID}` }),
    );
  });

  it('取得記録があるクーポンは 409 で削除できない', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: { id: COUPON_ID },
      claimedCount: 2,
      redeemedCount: 0,
    });
    const res = await callDelete();
    expect(res.status).toBe(409);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('クーポンが無ければ 404', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const res = await callDelete();
    expect(res.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });
});
