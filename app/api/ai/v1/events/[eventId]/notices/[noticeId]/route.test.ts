// app/api/ai/v1/events/[eventId]/notices/[noticeId]/route.test.ts
// AI編集の追加事項 削除 API:
// - confirmed が無ければ 409 で削除しない
// - confirmed で対象だけを消して保存する
// - 範囲外の id は 404
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  updateEvent: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE } from './route';

const EVENT_ID = 'event-1';

function deleteRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/notices/1`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
      body: JSON.stringify(body),
    },
  );
}

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, noticeId: '1' }),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      siteNotes: [
        { title: '開催日', body: '12月1日' },
        { title: '会場', body: '商店街' },
        { title: '駐車場', body: '駅前' },
      ],
    },
  });
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('DELETE /api/ai/v1/events/[eventId]/notices/[noticeId]', () => {
  it('confirmed が無ければ 409 で削除しない', async () => {
    const response = await DELETE(deleteRequest({}), params);
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingNotice).toMatchObject({ title: '会場' });
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('confirmed で対象だけを削除して保存する', async () => {
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteNotes: [
        { title: '開催日', body: '12月1日' },
        { title: '駐車場', body: '駅前' },
      ],
    });
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'delete' }),
    );
  });

  it('範囲外の id は 404', async () => {
    const response = await DELETE(deleteRequest({ confirmed: true }), {
      params: Promise.resolve({ eventId: EVENT_ID, noticeId: '9' }),
    });
    expect(response.status).toBe(404);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(deleteRequest({ confirmed: true }), params);
    expect(response.status).toBe(401);
  });
});
