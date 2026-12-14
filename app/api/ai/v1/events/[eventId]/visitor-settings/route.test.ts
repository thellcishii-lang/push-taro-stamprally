// app/api/ai/v1/events/[eventId]/visitor-settings/route.test.ts
// AI編集の参加者画面設定 API:
// - GET で帯の表示名とホーム画面アイコンを返す
// - PUT は省略で現在値を維持し、null で未設定に戻す
// - 不正なアイコンURLは 400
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

import { GET, PUT } from './route';

const EVENT_ID = 'event-1';

function putRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/visitor-settings`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: 'テストキー',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      bandDisplayName: '商店街',
      appIconUrl: 'https://example.com/icon.png',
    },
  });
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/events/[eventId]/visitor-settings', () => {
  it('現在の参加者画面設定を返す', async () => {
    const response = await GET(
      new Request(
        `http://localhost/api/ai/v1/events/${EVENT_ID}/visitor-settings`,
        { headers: { 'X-AI-Key': 'test-key' } },
      ),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.visitorSettings).toEqual({
      bandDisplayName: '商店街',
      appIconUrl: 'https://example.com/icon.png',
    });
  });
});

describe('PUT /api/ai/v1/events/[eventId]/visitor-settings', () => {
  it('表示名だけを変更し、アイコンは維持する', async () => {
    const response = await PUT(putRequest({ bandDisplayName: '中央通り' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      bandDisplayName: '中央通り',
      appIconUrl: 'https://example.com/icon.png',
    });
    const data = await response.json();
    expect(data.summary).toContain('中央通り');
  });

  it('null で未設定（ラリー名・既定アイコン）に戻す', async () => {
    const response = await PUT(
      putRequest({ bandDisplayName: null, appIconUrl: null }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      bandDisplayName: null,
      appIconUrl: null,
    });
  });

  it('不正なアイコンURLは 400 で保存しない', async () => {
    const response = await PUT(
      putRequest({ appIconUrl: 'http://example.com/icon.png' }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await PUT(putRequest({ bandDisplayName: 'x' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
