// app/api/events/[eventId]/chat/profile/route.test.ts
// 参加者本人のチャットアイコン保存 API:
// - 登録済みの参加者だけが自分のアイコンを保存できる
// - https の URL は保存し、未指定・空は「アイコンなし」で保存する
// - 形式の不正な URL は 400 で保存しない
// - 終了したプロジェクトでは保存できない
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  memberIdFromRequest: vi.fn(),
  deviceMemberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  setChatProfileIconUrl: vi.fn(),
  recordMemberDisplayName: vi.fn(),
  refreshMemberIconSnapshots: vi.fn(),
  subscriberExists: true,
}));

vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: mocks.subscriberExists }),
          }),
        }),
      }),
    }),
  },
  messaging: {},
}));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
  deviceMemberIdFromRequest: mocks.deviceMemberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-chat-store', () => ({
  setChatProfileIconUrl: mocks.setChatProfileIconUrl,
}));
vi.mock('@/lib/member-display-name', () => ({
  recordMemberDisplayName: mocks.recordMemberDisplayName,
}));
vi.mock('@/lib/member-friend-store', () => ({
  refreshMemberIconSnapshots: mocks.refreshMemberIconSnapshots,
}));

import { PUT } from './route';

const EVENT_ID = 'event-1';
const params = { params: Promise.resolve({ eventId: EVENT_ID }) };

function putRequest(body: unknown) {
  return new Request(`http://localhost/api/events/${EVENT_ID}/chat/profile`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: 'member-1' });
  mocks.deviceMemberIdFromRequest.mockResolvedValue({ memberId: 'member-1' });
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    status: 'live',
    finalizedAt: null,
  });
  mocks.setChatProfileIconUrl.mockResolvedValue(undefined);
  mocks.recordMemberDisplayName.mockResolvedValue(undefined);
  mocks.refreshMemberIconSnapshots.mockResolvedValue(undefined);
  mocks.subscriberExists = true;
});

describe('PUT /api/events/[eventId]/chat/profile', () => {
  it('https のアイコン URL を保存して返す', async () => {
    const response = await PUT(
      putRequest({ iconUrl: 'https://example.com/icon.jpg' }),
      params,
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      iconUrl: 'https://example.com/icon.jpg',
      name: '',
    });
    expect(mocks.setChatProfileIconUrl).toHaveBeenCalledWith(
      EVENT_ID,
      'member-1',
      'https://example.com/icon.jpg',
    );
    expect(mocks.refreshMemberIconSnapshots).toHaveBeenCalledWith(
      'member-1',
      'https://example.com/icon.jpg',
    );
  });

  it('名前を保存すると正本へ書き戻す（表示への反映）', async () => {
    const response = await PUT(
      putRequest({ iconUrl: null, name: '新しい名前' }),
      params,
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      iconUrl: null,
      name: '新しい名前',
    });
    expect(mocks.recordMemberDisplayName).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      memberId: 'member-1',
      deviceMemberId: 'member-1',
      name: '新しい名前',
    });
  });

  it('null は「アイコンなし」として保存する（元に戻す）', async () => {
    const response = await PUT(putRequest({ iconUrl: null }), params);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ iconUrl: null, name: '' });
    expect(mocks.setChatProfileIconUrl).toHaveBeenCalledWith(
      EVENT_ID,
      'member-1',
      null,
    );
  });

  it('https でない URL は 400 で保存しない', async () => {
    const response = await PUT(
      putRequest({ iconUrl: 'http://example.com/icon.jpg' }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.setChatProfileIconUrl).not.toHaveBeenCalled();
  });

  it('未登録の参加者は 403 で保存しない', async () => {
    mocks.subscriberExists = false;
    const response = await PUT(
      putRequest({ iconUrl: 'https://example.com/icon.jpg' }),
      params,
    );
    expect(response.status).toBe(403);
    expect(mocks.setChatProfileIconUrl).not.toHaveBeenCalled();
  });

  it('終了したプロジェクトでは 403 で保存しない', async () => {
    mocks.getEvent.mockResolvedValue({
      id: EVENT_ID,
      status: 'ended',
      finalizedAt: null,
    });
    const response = await PUT(
      putRequest({ iconUrl: 'https://example.com/icon.jpg' }),
      params,
    );
    expect(response.status).toBe(403);
    expect(mocks.setChatProfileIconUrl).not.toHaveBeenCalled();
  });

  it('認証エラーはそのまま返す', async () => {
    const { NextResponse } = await import('next/server');
    mocks.memberIdFromRequest.mockResolvedValue({
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    });
    const response = await PUT(
      putRequest({ iconUrl: 'https://example.com/icon.jpg' }),
      params,
    );
    expect(response.status).toBe(401);
    expect(mocks.setChatProfileIconUrl).not.toHaveBeenCalled();
  });
});
