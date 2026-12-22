// app/api/portal/add/route.test.ts
// 「マイポータルに追加」の状態取得・実行 API の検証。
// 本人キーはタイル同期と同じキー（memberIdFromRequest: SMS は
// 電話番号ハッシュ、端末認証は別名解決済み）を使い、追加成功時だけ
// 確認表示つきのポータル入口 URL を返す。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(async () => null),
  memberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  addParticipationToPortal: vi.fn(),
  getPortalAddedState: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/portal-link', () => ({
  addParticipationToPortal: mocks.addParticipationToPortal,
  getPortalAddedState: mocks.getPortalAddedState,
  buildUnifiedPortalSessionUrl: (
    identityKey: string,
    options?: { addedDestinationId?: string },
  ) =>
    `https://push-taro.com/api/portal/session?link_product=stamprally&link_key=${identityKey}` +
    (options?.addedDestinationId
      ? `&added_destination=${options.addedDestinationId}`
      : ''),
}));

import { GET, POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: 'member-1' });
  mocks.getEvent.mockResolvedValue({ id: 'event-1', name: '神楽カレー' });
  mocks.getPortalAddedState.mockResolvedValue({
    registered: true,
    added: false,
  });
  mocks.addParticipationToPortal.mockResolvedValue('added');
});

describe('GET /api/portal/add（追加状態）', () => {
  it('サーバーの控えで判定した追加状態を返す', async () => {
    const res = await GET(
      new Request('http://localhost/api/portal/add?eventId=event-1'),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      registered: true,
      added: false,
      memberId: 'member-1',
    });
    expect(mocks.memberIdFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      'event-1',
    );
    expect(mocks.getPortalAddedState).toHaveBeenCalledWith(
      'event-1',
      'member-1',
    );
  });

  it('eventId が無ければ 400', async () => {
    const res = await GET(new Request('http://localhost/api/portal/add'));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/portal/add（1タップ追加）', () => {
  function post(body: unknown) {
    return POST(
      new Request('http://localhost/api/portal/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  }

  it('追加成功で確認表示つきのポータル入口 URL を返す', async () => {
    const res = await post({ eventId: 'event-1' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      added: true,
      alreadyAdded: false,
      memberId: 'member-1',
      portalUrl:
        'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1&added_destination=event-1',
    });
    expect(mocks.addParticipationToPortal).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-1' }),
      'member-1',
    );
  });

  it('既に追加済みなら alreadyAdded で返す（冪等）', async () => {
    mocks.addParticipationToPortal.mockResolvedValue('already-added');
    const res = await post({ eventId: 'event-1' });
    await expect(res.json()).resolves.toMatchObject({
      added: true,
      alreadyAdded: true,
    });
  });

  it('未登録は 403、送信失敗は 502 で遷移先を返さない', async () => {
    mocks.addParticipationToPortal.mockResolvedValue('not-registered');
    expect((await post({ eventId: 'event-1' })).status).toBe(403);
    mocks.addParticipationToPortal.mockResolvedValue('failed');
    const res = await post({ eventId: 'event-1' });
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.not.toHaveProperty('portalUrl');
  });

  it('プロジェクトが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    expect((await post({ eventId: 'missing' })).status).toBe(404);
    expect(mocks.addParticipationToPortal).not.toHaveBeenCalled();
  });
});
