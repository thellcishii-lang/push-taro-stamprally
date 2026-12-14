// app/api/events/[eventId]/options/apply/route.test.ts
// オプション申込 API:
// - 確認画面の確定（confirmed: true）が無ければ記録もメールも作らない
// - 確定で申込を記録し、契約者・運営へ受付メールを送る
// - 既に有効なオプションは 409
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  sendOptionApplicationEmails: vi.fn(),
  addApplication: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: () => ({
      doc: () => ({
        collection: () => ({ add: mocks.addApplication }),
      }),
    }),
  },
}));
vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));
vi.mock('@/lib/option-apply', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/option-apply')>()),
  sendOptionApplicationEmails: mocks.sendOptionApplicationEmails,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/options/apply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID, name: 'テスト商店街' },
  });
  mocks.findOrganizerByOwnerUid.mockResolvedValue({
    contractId: 'contract-1',
    email: 'owner@example.com',
    billingOptionEnabled: false,
    adsOptionEnabled: false,
  });
  mocks.addApplication.mockResolvedValue({ id: 'app-1' });
  mocks.sendOptionApplicationEmails.mockResolvedValue({
    organizerSent: true,
    operatorSent: true,
  });
});

describe('POST /api/events/[eventId]/options/apply', () => {
  it('所有者でなければそのエラーを返す', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: NextResponse.json({ error: '権限がありません' }, { status: 403 }),
    });
    const response = await POST(
      postRequest({ kind: 'billing', confirmed: true }),
      params,
    );
    expect(response.status).toBe(403);
    expect(mocks.addApplication).not.toHaveBeenCalled();
  });

  it('confirmed が無ければ 409 で記録もメールも作らない', async () => {
    const response = await POST(postRequest({ kind: 'billing' }), params);
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(mocks.addApplication).not.toHaveBeenCalled();
    expect(mocks.sendOptionApplicationEmails).not.toHaveBeenCalled();
  });

  it('種類が不正なら 400', async () => {
    const response = await POST(
      postRequest({ kind: 'coupon', confirmed: true }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.addApplication).not.toHaveBeenCalled();
  });

  it('既に有効なオプションは 409', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      contractId: 'contract-1',
      email: 'owner@example.com',
      billingOptionEnabled: true,
      adsOptionEnabled: false,
    });
    const response = await POST(
      postRequest({ kind: 'billing', confirmed: true }),
      params,
    );
    expect(response.status).toBe(409);
    expect(mocks.addApplication).not.toHaveBeenCalled();
  });

  it('確定で申込を記録し、受付メールを送って決済URLを返す', async () => {
    const response = await POST(
      postRequest({ kind: 'ads', confirmed: true }),
      params,
    );
    expect(response.status).toBe(201);
    expect(mocks.addApplication).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ads',
        contractId: 'contract-1',
        priceExcl: 15800,
        amountCharged: 17380,
      }),
    );
    expect(mocks.sendOptionApplicationEmails).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ads',
        applicationId: 'app-1',
        organizerEmail: 'owner@example.com',
      }),
    );
    const data = await response.json();
    expect(data.paymentUrl).toBe('https://push-taro.com/stamprally-account');
    expect(data.mailSent).toBe(true);
  });
});
