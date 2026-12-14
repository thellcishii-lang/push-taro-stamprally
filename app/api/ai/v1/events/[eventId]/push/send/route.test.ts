// app/api/ai/v1/events/[eventId]/push/send/route.test.ts
// AI編集のプッシュ即時送信 API:
// - 主催者の確認（confirmed: true）が無ければ 409 で送信しない
// - 確認があれば管理画面と同じ経路で即時送信する
// - couponId は実在するクーポンだけ受け付ける
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  createCampaignRecord: vi.fn(),
  executeCampaign: vi.fn(),
  getCampaign: vi.fn(),
  getCoupon: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-push', () => ({
  createCampaignRecord: mocks.createCampaignRecord,
  executeCampaign: mocks.executeCampaign,
  getCampaign: mocks.getCampaign,
  jstDateTimeString: () => '2026-12-01T10:00',
}));
vi.mock('@/lib/event-coupon', () => ({
  getCoupon: mocks.getCoupon,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { POST } from './route';

const EVENT_ID = 'event-1';

function postRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/push/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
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
  mocks.createCampaignRecord.mockResolvedValue({
    id: 'campaign-1',
    title: 'お知らせ',
  });
  mocks.executeCampaign.mockResolvedValue({ sent: true, sentCount: 42 });
  mocks.getCampaign.mockResolvedValue({
    id: 'campaign-1',
    title: 'お知らせ',
    status: 'sent',
  });
  mocks.getCoupon.mockResolvedValue({ id: 'coupon-1' });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('POST /api/ai/v1/events/[eventId]/push/send', () => {
  it('認証で弾かれたらそのエラーを返し、送信しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await POST(
      postRequest({ title: 't', body: 'b', confirmed: true }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(401);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('confirmed が無ければ 409 で送信しない（確認カード必須）', async () => {
    const response = await POST(postRequest({ title: 't', body: 'b' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingPush).toMatchObject({ title: 't', body: 'b' });
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
    expect(mocks.executeCampaign).not.toHaveBeenCalled();
  });

  it('confirmed: true で即時送信し、履歴に残す', async () => {
    const response = await POST(
      postRequest({ title: 'お知らせ', body: '本文', confirmed: true }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(201);
    expect(mocks.createCampaignRecord).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ kind: 'instant', title: 'お知らせ' }),
    );
    expect(mocks.executeCampaign).toHaveBeenCalledWith(EVENT_ID, 'campaign-1');
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'send', target: 'push' }),
    );
  });

  it('存在しないクーポンは 404 で送信しない', async () => {
    mocks.getCoupon.mockResolvedValue(null);
    const response = await POST(
      postRequest({
        title: 't',
        body: 'b',
        couponId: 'missing',
        confirmed: true,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(404);
    expect(mocks.createCampaignRecord).not.toHaveBeenCalled();
  });

  it('送信に失敗したら 502 で理由を返す', async () => {
    mocks.executeCampaign.mockResolvedValue({
      sent: false,
      reason: '購読者がいません',
    });
    const response = await POST(
      postRequest({ title: 't', body: 'b', confirmed: true }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(502);
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });
});
