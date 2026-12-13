// app/api/ai/v1/me/coupons/[couponId]/route.test.ts
// 参加店の自分専用キーのクーポン1件の変更・削除:
// - 他店のクーポンは変更も削除もできない（404 で存在を隠す）
// - 変更はタイトル・説明・キーワードだけ（公開・承認・支払いの
//   状態は updateCoupon 側が保持する）
// - 削除は確認カード必須（confirmed: true が無いと 409）
// - 取得記録があるクーポンは削除できない（409）
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  recordAiEditLog: vi.fn(),
  getCoupon: vi.fn(),
  updateCoupon: vi.fn(),
  deleteCoupon: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
  updateCoupon: mocks.updateCoupon,
  deleteCoupon: mocks.deleteCoupon,
}));

import { DELETE, PUT } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR = {
  id: 'exhibitor-1',
  kind: 'shop',
  name: 'テスト食堂',
  couponPaid: false,
};

function coupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coupon-1',
    exhibitorId: EXHIBITOR.id,
    exhibitorName: EXHIBITOR.name,
    title: '大盛り無料',
    description: '',
    titleI18n: {},
    descriptionI18n: {},
    keywords: [],
    active: true,
    issuedBy: 'shop',
    paymentPending: false,
    feeAmount: null,
    approvalStatus: 'approved',
    ...overrides,
  };
}

function guard(exhibitor = EXHIBITOR) {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
    exhibitor,
  };
}

function params(couponId = 'coupon-1') {
  return { params: Promise.resolve({ couponId }) };
}

function putRequest(body: unknown, couponId = 'coupon-1') {
  return new Request(
    `http://localhost/api/ai/v1/me/coupons/${couponId}`,
    {
      method: 'PUT',
      headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
}

function deleteRequest(body?: unknown, couponId = 'coupon-1') {
  return new Request(
    `http://localhost/api/ai/v1/me/coupons/${couponId}`,
    {
      method: 'DELETE',
      headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireExhibitorAiKey.mockResolvedValue(guard());
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.getCoupon.mockResolvedValue(coupon());
  mocks.updateCoupon.mockImplementation(
    async (_eventId: string, _couponId: string, input: Record<string, unknown>) => ({
      ...coupon(),
      title: (input.title as string) ?? '大盛り無料',
    }),
  );
  mocks.deleteCoupon.mockResolvedValue({ ok: true, coupon: coupon() });
});

describe('PUT /api/ai/v1/me/coupons/{couponId}', () => {
  it('自店のクーポンを変更できる', async () => {
    const response = await PUT(putRequest({ title: '大盛り無料（平日）' }), params());
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
      expect.objectContaining({ title: '大盛り無料（平日）' }),
    );
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'update' }),
    );
  });

  it('取得・使用期間だけの変更もできる（null は制限なしに戻す）', async () => {
    const response = await PUT(
      putRequest({ useFrom: '2027-01-01', useUntil: null }),
      params(),
    );
    expect(response.status).toBe(200);
    expect(mocks.updateCoupon).toHaveBeenCalledWith(
      EVENT_ID,
      'coupon-1',
      expect.objectContaining({ useFrom: '2027-01-01', useUntil: null }),
    );
  });

  it('他店のクーポンは 404 で変更できない', async () => {
    mocks.getCoupon.mockResolvedValue(
      coupon({ exhibitorId: 'exhibitor-2', title: '他店のクーポン' }),
    );
    const response = await PUT(putRequest({ title: '書き換え' }), params());
    expect(response.status).toBe(404);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('変更項目が無ければ 400', async () => {
    const response = await PUT(putRequest({}), params());
    expect(response.status).toBe(400);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });

  it('imageUrl を送ると 400（スタンプラリーのクーポンに画像はない）', async () => {
    const response = await PUT(
      putRequest({ imageUrl: 'https://example.com/a.jpg' }),
      params(),
    );
    expect(response.status).toBe(400);
    expect(mocks.updateCoupon).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/ai/v1/me/coupons/{couponId}', () => {
  it('確認（confirmed: true）が無いと 409 で削除されない', async () => {
    const response = await DELETE(deleteRequest(), params());
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.confirmationRequired).toBe(true);
    expect(body.coupon.id).toBe('coupon-1');
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('確認済みなら削除できる', async () => {
    const response = await DELETE(
      deleteRequest({ confirmed: true }),
      params(),
    );
    expect(response.status).toBe(200);
    expect(mocks.deleteCoupon).toHaveBeenCalledWith(EVENT_ID, 'coupon-1');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ action: 'delete' }),
    );
  });

  it('他店のクーポンは確認済みでも 404 で削除できない', async () => {
    mocks.getCoupon.mockResolvedValue(
      coupon({ exhibitorId: 'exhibitor-2' }),
    );
    const response = await DELETE(
      deleteRequest({ confirmed: true }),
      params(),
    );
    expect(response.status).toBe(404);
    expect(mocks.deleteCoupon).not.toHaveBeenCalled();
  });

  it('取得記録があるクーポンは 409 で削除できない', async () => {
    mocks.deleteCoupon.mockResolvedValue({
      ok: false,
      reason: 'has-claims',
      coupon: coupon(),
      claimedCount: 3,
      redeemedCount: 1,
    });
    const response = await DELETE(
      deleteRequest({ confirmed: true }),
      params(),
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain('取得3件');
  });
});
