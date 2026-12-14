// app/api/ai/v1/events/[eventId]/push/[campaignId]/route.test.ts
// AI編集のプッシュ削除・取消 API:
// - confirmed が無ければ 409 で何もしない
// - 予約中は取消、下書きは削除、送信済みは 409
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getCampaign: vi.fn(),
  cancelCampaign: vi.fn(),
  deleteCampaign: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-push', () => ({
  getCampaign: mocks.getCampaign,
  cancelCampaign: mocks.cancelCampaign,
  deleteCampaign: mocks.deleteCampaign,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';

const EVENT_ID = 'event-1';
const CAMPAIGN_ID = 'campaign-1';

function deleteRequest(body?: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/push/${CAMPAIGN_ID}`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, campaignId: CAMPAIGN_ID }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.cancelCampaign.mockResolvedValue({
    id: CAMPAIGN_ID,
    title: '予約配信',
    status: 'cancelled',
  });
  mocks.deleteCampaign.mockResolvedValue({
    id: CAMPAIGN_ID,
    title: '下書き',
    status: 'draft',
  });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/push/[campaignId]', () => {
  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(401);
  });

  it('confirmed が無ければ 409 で取消も削除もしない', async () => {
    mocks.getCampaign.mockResolvedValue({
      id: CAMPAIGN_ID,
      title: '予約配信',
      status: 'scheduled',
      scheduledAt: '2026-12-02T10:00',
    });
    const response = await DELETE(deleteRequest({}), params);
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(mocks.cancelCampaign).not.toHaveBeenCalled();
    expect(mocks.deleteCampaign).not.toHaveBeenCalled();
  });

  it('予約中は confirmed で取消する', async () => {
    mocks.getCampaign.mockResolvedValue({
      id: CAMPAIGN_ID,
      title: '予約配信',
      status: 'scheduled',
      scheduledAt: '2026-12-02T10:00',
    });
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(200);
    expect(mocks.cancelCampaign).toHaveBeenCalledWith(EVENT_ID, CAMPAIGN_ID);
    expect(mocks.deleteCampaign).not.toHaveBeenCalled();
  });

  it('下書きは confirmed で削除する', async () => {
    mocks.getCampaign.mockResolvedValue({
      id: CAMPAIGN_ID,
      title: '下書き',
      status: 'draft',
      scheduledAt: null,
    });
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(200);
    expect(mocks.deleteCampaign).toHaveBeenCalledWith(EVENT_ID, CAMPAIGN_ID);
    expect(mocks.cancelCampaign).not.toHaveBeenCalled();
  });

  it('送信済みは 409 で削除も取消もしない', async () => {
    mocks.getCampaign.mockResolvedValue({
      id: CAMPAIGN_ID,
      title: '送信済み',
      status: 'sent',
      scheduledAt: '2026-12-01T10:00',
    });
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(409);
    expect(mocks.cancelCampaign).not.toHaveBeenCalled();
    expect(mocks.deleteCampaign).not.toHaveBeenCalled();
  });

  it('存在しない配信は 404', async () => {
    mocks.getCampaign.mockResolvedValue(null);
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(404);
  });
});
