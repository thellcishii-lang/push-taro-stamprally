// app/api/ai/v1/events/[eventId]/gacha/route.test.ts
// AI編集のガチャ設定 API:
// - 認証ガードで弾かれたらそのまま返し、保存しない
// - 景品に影響する変更は確認（confirmed: true）が無ければ 409 で止める
// - 確認済みなら管理画面と同じ検証を通して保存し、要約と履歴が残る
// - 同じ内容の再送は確認なしで通る（影響なし）
// - 検証エラーは 400 で文章の理由を返す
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
vi.mock('@/lib/event-ai-edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/event-ai-edit')>()),
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, PUT } from './route';

const EVENT_ID = 'event-1';

function guardOk() {
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      name: 'テストプロジェクト',
      gachaEnabled: false,
      gachaPrizes: [],
    },
  });
}

function putRequest(body: unknown) {
  return new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/gacha`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'secret' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  guardOk();
});

describe('GET /api/ai/v1/events/[eventId]/gacha', () => {
  it('現在のガチャ設定を返す', async () => {
    const response = await GET(
      new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/gacha`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      gachaEnabled: false,
      gachaPrizes: [],
    });
  });
});

describe('PUT /api/ai/v1/events/[eventId]/gacha', () => {
  it('認証で弾かれたらそのエラーを返し、保存しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await PUT(
      putRequest({ gachaEnabled: true, gachaPrizes: [] }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(401);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('景品に影響する変更は確認が無ければ 409 で止め、変更内容を返す', async () => {
    const response = await PUT(
      putRequest({
        gachaEnabled: true,
        gachaPrizes: [
          { rank: 1, name: '500円引きクーポン', probability: 10, stock: 5 },
        ],
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.confirmationRequired).toBe(true);
    expect(body.changes.join('')).toContain('ガチャを有効にしました');
    expect(body.changes.join('')).toContain('500円引きクーポン');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('確認済みなら保存し、要約を返して履歴を残す', async () => {
    const response = await PUT(
      putRequest({
        gachaEnabled: true,
        gachaPrizes: [
          { rank: 1, name: '500円引きクーポン', probability: 10, stock: 5 },
        ],
        confirmed: true,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.gachaEnabled).toBe(true);
    expect(body.summary).toContain('ガチャを有効にしました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      gachaEnabled: true,
      gachaPrizes: [
        { rank: 1, name: '500円引きクーポン', probability: 10, stock: 5 },
      ],
    });
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ target: 'gacha' }),
    );
  });

  it('同じ内容の再送は確認なしで通る（景品に影響しない）', async () => {
    const response = await PUT(
      putRequest({ gachaEnabled: false, gachaPrizes: [] }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.summary).toContain('変更はありませんでした');
  });

  it('検証エラーは 400 で理由を返し、保存しない', async () => {
    const response = await PUT(
      putRequest({
        gachaEnabled: true,
        gachaPrizes: [
          { rank: 1, name: 'a', probability: 60, stock: null },
          { rank: 2, name: 'b', probability: 50, stock: null },
        ],
        confirmed: true,
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('100%以内');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
