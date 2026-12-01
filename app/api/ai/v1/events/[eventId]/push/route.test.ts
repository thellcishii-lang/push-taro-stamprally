// app/api/ai/v1/events/[eventId]/push/route.test.ts
// AI編集のプッシュ API:
// - 認証で弾かれたら作成しない
// - scheduledAt なしは下書き（draft）として作成する
// - scheduledAt ありは予約として作成する（分単位で指定可・未来のみ。
//   スタンプラリーは15分刻みに限らない）
// - couponId は実在するクーポンだけ受け付け、配信レコードへ渡す
// - 即時送信の経路は無い（scheduledAt なしでも送信関数は呼ばれない）
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  createCampaignRecord: vi.fn(),
  listCampaigns: vi.fn(),
  getCoupon: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
}));
vi.mock('@/lib/event-push', () => ({
  createCampaignRecord: mocks.createCampaignRecord,
  listCampaigns: mocks.listCampaigns,
  // 実物と同じ判定（形式のみ。分単位で指定可）
  isValidScheduleDateTime: (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
    const hour = Number(value.slice(11, 13));
    const minute = Number(value.slice(14, 16));
    return hour <= 23 && minute <= 59;
  },
  jstDateTimeString: () => '2026-12-01T10:00',
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'secret' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.getCoupon.mockResolvedValue({ id: 'coupon-1', title: 'テストクーポン' });
  mocks.createCampaignRecord.mockImplementation(
    async (_eventId: string, input: Record<string, unknown>) => ({
      id: 'campaign-1',
      title: input.title,
      body: input.body,
      kind: input.kind,
      status: input.draft ? 'draft' : 'scheduled',
      scheduledAt: input.scheduledAt,
      couponId: input.couponId ?? null,
    }),
  );
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/push', () => {
  it('認証で弾かれたらそのエラーを返し、作成しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(postRequest({ title: 't', body: 'b' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('scheduledAt なしは下書きとして作成する（送信されない）', async () => {
    const response = await POST(
      postRequest({ title: 'ラリー当日のご案内', body: '本文です' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.createCampaignRecord).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        title: 'ラリー当日のご案内',
        draft: true,
        scheduledAt: null,
        ownerUid: 'owner-1',
      }),
    );
    const body = await response.json();
    expect(body.campaign.status).toBe('draft');
    expect(body.summary).toContain('下書きを作成しました');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({ target: 'push' }),
    );
  });

  it('未来の scheduledAt は予約として作成する（分単位で指定可）', async () => {
    const response = await POST(
      postRequest({
        title: 'スタート時刻のご案内',
        body: '本文です',
        scheduledAt: '2026-12-31T09:50',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.createCampaignRecord).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        kind: 'scheduled',
        scheduledAt: '2026-12-31T09:50',
      }),
    );
    const body = await response.json();
    expect(body.summary).toContain('予約を作成しました');
  });

  it('形式が不正な時刻は 400', async () => {
    const response = await POST(
      postRequest({
        title: 't',
        body: 'b',
        scheduledAt: '2026-12-31 09:50',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('過去の時刻は 400', async () => {
    const response = await POST(
      postRequest({
        title: 't',
        body: 'b',
        scheduledAt: '2026-12-01T09:00',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('タイトルや本文が空なら 400', async () => {
    const response = await POST(postRequest({ title: ' ', body: '' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('couponId があれば検証して配信レコードへ渡す', async () => {
    const response = await POST(
      postRequest({
        title: 'クーポンのお知らせ',
        body: '本文です',
        couponId: 'coupon-1',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.getCoupon).toHaveBeenCalledWith(EVENT_ID, 'coupon-1');
    expect(mocks.createCampaignRecord).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ couponId: 'coupon-1' }),
    );
  });

  it('存在しない couponId は 400 で、作成しない', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await POST(
      postRequest({
        title: 'クーポンのお知らせ',
        body: '本文です',
        couponId: 'missing',
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });
});
