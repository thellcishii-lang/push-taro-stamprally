// app/api/events/[eventId]/exhibitors/[exhibitorId]/coupon-paid/route.test.ts
// クーポン可（入金確認済み）切り替え API: 管理人だけが付け替えられ、
// 不正な入力は弾くことを検証する。手動入金確認ボタンの後段もこの口を使う。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  getExhibitor: vi.fn(),
  setExhibitorCouponPaid: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  setExhibitorCouponPaid: mocks.setExhibitorCouponPaid,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'shop-1';

function callPost(body: unknown) {
  return POST(
    new Request(
      `http://localhost/api/events/${EVENT_ID}/exhibitors/${EXHIBITOR_ID}/coupon-paid`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      },
    ),
    {
      params: Promise.resolve({ eventId: EVENT_ID, exhibitorId: EXHIBITOR_ID }),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID },
  });
  mocks.getExhibitor.mockResolvedValue({ id: EXHIBITOR_ID, couponPaid: false });
  mocks.setExhibitorCouponPaid.mockResolvedValue(undefined);
});

describe('POST（クーポン可の切り替え）', () => {
  it('paid: true でクーポン可を立てる', async () => {
    const res = await callPost({ paid: true });
    expect(res.status).toBe(200);
    expect(mocks.setExhibitorCouponPaid).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      true,
    );
    const body = await res.json();
    expect(body.couponPaid).toBe(true);
  });

  it('paid: false でクーポン可を下ろす', async () => {
    const res = await callPost({ paid: false });
    expect(res.status).toBe(200);
    expect(mocks.setExhibitorCouponPaid).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      false,
    );
  });

  it('paid が真偽値でなければ 400', async () => {
    const res = await callPost({ paid: 'yes' });
    expect(res.status).toBe(400);
    expect(mocks.setExhibitorCouponPaid).not.toHaveBeenCalled();
  });

  it('参加店が無ければ 404', async () => {
    mocks.getExhibitor.mockResolvedValue(null);
    const res = await callPost({ paid: true });
    expect(res.status).toBe(404);
    expect(mocks.setExhibitorCouponPaid).not.toHaveBeenCalled();
  });
});
