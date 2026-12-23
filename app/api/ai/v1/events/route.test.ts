// app/api/ai/v1/events/route.test.ts
// AI編集のプロジェクト発見 API:
// - キーだけで所属プロジェクト（id・名前・状態・期間）が返る
// - 認証で弾かれたらそのままエラーを返す（プロジェクト情報は出さない）
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKeyDiscovery: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKeyDiscovery: mocks.requireAiEditKeyDiscovery,
}));

import { GET } from './route';

const EVENT = {
  id: 'event-1',
  name: 'テストラリー',
  status: 'live',
  startDate: '2026-12-01',
  endDate: '2027-01-31',
  ownerUid: 'owner-1',
  couponCap: 100,
};

function getRequest() {
  return new Request('http://localhost/api/ai/v1/events', {
    headers: { 'X-AI-Key': 'secret' },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKeyDiscovery.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: EVENT,
  });
});

describe('GET /api/ai/v1/events（キーからのプロジェクト発見）', () => {
  it('キーの所属プロジェクトだけを返す', async () => {
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      events: [
        {
          id: 'event-1',
          name: 'テストラリー',
          status: 'live',
          startDate: '2026-12-01',
          endDate: '2027-01-31',
                },
      ],
    });
  });

  it('認証エラーはそのまま返し、プロジェクト情報は出さない', async () => {
    mocks.requireAiEditKeyDiscovery.mockResolvedValue({
      error: NextResponse.json(
        { error: 'AI編集キーが正しくありません。' },
        { status: 401 },
      ),
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.events).toBeUndefined();
  });
});
