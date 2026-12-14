// app/api/ai/v1/events/[eventId]/shop-billings/[exhibitorId]/route.test.ts
// AI編集の店舗課金 発行・解約 API:
// - 課金オプション無効なら 404（存在を隠す）
// - 発行・解約とも confirmed 必須（お金の操作）
// - 既存サブスクリプションへの再発行は 409
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getExhibitor: vi.fn(),
  findEnabledBillingOrganizer: vi.fn(),
  getShopBilling: vi.fn(),
  parseMonthlyAmount: vi.fn(),
  startShopBilling: vi.fn(),
  cancelShopBilling: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
}));
vi.mock('@/lib/event-billing', () => ({
  findEnabledBillingOrganizer: mocks.findEnabledBillingOrganizer,
  getShopBilling: mocks.getShopBilling,
  parseMonthlyAmount: mocks.parseMonthlyAmount,
  startShopBilling: mocks.startShopBilling,
  cancelShopBilling: mocks.cancelShopBilling,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST as issue } from './route';
import { POST as cancel } from './cancel/route';

const EVENT_ID = 'event-1';
const SHOP_ID = 'shop-1';

function request(path: string, body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
    body: JSON.stringify(body),
  });
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, exhibitorId: SHOP_ID }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.findEnabledBillingOrganizer.mockResolvedValue({
    contractId: 'contract-1',
  });
  mocks.getExhibitor.mockResolvedValue({ id: SHOP_ID, name: '八百屋', kind: 'shop' });
  mocks.getShopBilling.mockResolvedValue(null);
  mocks.parseMonthlyAmount.mockReturnValue({ ok: true, value: 3000 });
  mocks.startShopBilling.mockResolvedValue({
    ok: true,
    billing: { status: 'pending' },
    checkoutUrl: 'https://checkout.stripe.com/test',
  });
  mocks.cancelShopBilling.mockResolvedValue({
    ok: true,
    billing: { status: 'canceled' },
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST shop-billings/[exhibitorId]（発行）', () => {
  it('課金オプション無効なら 404', async () => {
    mocks.findEnabledBillingOrganizer.mockResolvedValue(null);
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, {
        monthlyAmount: 3000,
        confirmed: true,
      }),
      params,
    );
    expect(response.status).toBe(404);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('confirmed が無ければ 409 で発行しない', async () => {
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, { monthlyAmount: 3000 }),
      params,
    );
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingBilling).toMatchObject({ monthlyAmount: 3000 });
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('confirmed で発行し、checkoutUrl を返す（要約にURLを含めない）', async () => {
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, {
        monthlyAmount: 3000,
        confirmed: true,
      }),
      params,
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.checkoutUrl).toBe('https://checkout.stripe.com/test');
    expect(data.summary).not.toContain('checkout.stripe.com');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'create', target: 'shop-billings' }),
    );
  });

  it('既存サブスクリプションには再発行しない（409）', async () => {
    mocks.getShopBilling.mockResolvedValue({
      stripeSubscriptionId: 'sub_1',
      status: 'active',
    });
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, {
        monthlyAmount: 3000,
        confirmed: true,
      }),
      params,
    );
    expect(response.status).toBe(409);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });

  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, {
        monthlyAmount: 3000,
        confirmed: true,
      }),
      params,
    );
    expect(response.status).toBe(401);
  });

  it('協賛・スポットは店舗課金の対象外（404）', async () => {
    mocks.getExhibitor.mockResolvedValue({
      id: SHOP_ID,
      name: '協賛企業',
      kind: 'advertiser',
    });
    const response = await issue(
      request(`/shop-billings/${SHOP_ID}`, {
        monthlyAmount: 3000,
        confirmed: true,
      }),
      params,
    );
    expect(response.status).toBe(404);
    expect(mocks.startShopBilling).not.toHaveBeenCalled();
  });
});

describe('POST shop-billings/[exhibitorId]/cancel（解約）', () => {
  beforeEach(() => {
    mocks.getShopBilling.mockResolvedValue({
      stripeSubscriptionId: 'sub_1',
      status: 'active',
    });
  });

  it('confirmed が無ければ 409 で解約しない', async () => {
    const response = await cancel(
      request(`/shop-billings/${SHOP_ID}/cancel`, {}),
      params,
    );
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(mocks.cancelShopBilling).not.toHaveBeenCalled();
  });

  it('confirmed で解約する', async () => {
    const response = await cancel(
      request(`/shop-billings/${SHOP_ID}/cancel`, { confirmed: true }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.cancelShopBilling).toHaveBeenCalledWith(
      expect.anything(),
      'contract-1',
      EVENT_ID,
      SHOP_ID,
    );
  });

  it('解約できる課金が無ければ 409', async () => {
    mocks.getShopBilling.mockResolvedValue(null);
    const response = await cancel(
      request(`/shop-billings/${SHOP_ID}/cancel`, { confirmed: true }),
      params,
    );
    expect(response.status).toBe(409);
    expect(mocks.cancelShopBilling).not.toHaveBeenCalled();
  });
});
