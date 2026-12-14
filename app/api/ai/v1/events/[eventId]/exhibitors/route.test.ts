// app/api/ai/v1/events/[eventId]/exhibitors/route.test.ts
// AI編集の参加店 一覧・登録 API:
// - 一覧は参加店（shop）だけを返す（協賛・スポットは出さない）
// - 登録は管理画面と同じ registerExhibitor を通し、コードは返さない
// - 協賛・スポットの kind はこの入口では断る（範囲ガード）
// - 課金オプション有効時は住所必須
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  listExhibitors: vi.fn(),
  registerExhibitor: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  listExhibitors: mocks.listExhibitors,
}));
vi.mock('@/lib/exhibitor-access', () => {
  class ExhibitorAccessError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    ExhibitorAccessError,
    registerExhibitor: mocks.registerExhibitor,
    parseRegistrationAddress: (value: unknown, required: boolean) => {
      const text = typeof value === 'string' ? value.trim() : '';
      if (required && !text) {
        return { ok: false, error: '住所が必要です' };
      }
      return { ok: true, value: text };
    },
  };
});
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, POST } from './route';

const EVENT_ID = 'event-1';

function shop(id: string, name: string) {
  return {
    id,
    name,
    email: `${id}@example.com`,
    kind: 'shop',
    source: 'admin',
    delistedAt: null,
    closedAt: null,
    couponPaid: false,
  };
}

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: 'テストキー',
    event: { id: EVENT_ID, ownerUid: 'owner-1', name: 'テストラリー' },
  });
  mocks.findOrganizerByOwnerUid.mockResolvedValue({
    billingOptionEnabled: false,
  });
  mocks.listExhibitors.mockResolvedValue([
    shop('shop-1', '八百屋'),
    { ...shop('adv-1', '協賛企業'), kind: 'advertiser' },
    { ...shop('spot-1', '駅前スポット'), kind: 'spot' },
  ]);
  mocks.registerExhibitor.mockResolvedValue({
    exhibitorId: 'shop-2',
    email: 'new@example.com',
    mailSent: true,
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/events/[eventId]/exhibitors', () => {
  it('参加店だけを返す', async () => {
    const response = await GET(
      new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors`, {
        headers: { 'X-AI-Key': 'test-key' },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.exhibitors).toHaveLength(1);
    expect(data.exhibitors[0]).toMatchObject({ id: 'shop-1', kind: 'shop' });
  });
});

describe('POST /api/ai/v1/events/[eventId]/exhibitors', () => {
  it('参加店を登録し、コードを含めずに返す', async () => {
    mocks.listExhibitors.mockResolvedValue([shop('shop-2', '新しい店')]);
    const response = await POST(
      postRequest({ name: '新しい店', email: 'new@example.com' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.registerExhibitor).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'shop', name: '新しい店' }),
    );
    const data = await response.json();
    expect(data.exhibitor).toMatchObject({ id: 'shop-2' });
    expect(data.mailSent).toBe(true);
    expect(JSON.stringify(data)).not.toContain('accessCode');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'create', target: 'exhibitors' }),
    );
  });

  it('協賛・スポットの kind は断る（範囲ガード）', async () => {
    for (const kind of ['advertiser', 'spot']) {
      const response = await POST(
        postRequest({ name: '店', email: 'a@example.com', kind }),
        { params: Promise.resolve({ eventId: EVENT_ID }) },
      );
      expect(response.status).toBe(400);
    }
    expect(mocks.registerExhibitor).not.toHaveBeenCalled();
  });

  it('課金オプション有効時は住所必須', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: true,
    });
    const response = await POST(
      postRequest({ name: '店', email: 'a@example.com' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.registerExhibitor).not.toHaveBeenCalled();
  });

  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest({ name: '店' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.registerExhibitor).not.toHaveBeenCalled();
  });
});
