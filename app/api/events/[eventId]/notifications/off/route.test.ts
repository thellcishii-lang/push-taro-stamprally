// app/api/events/[eventId]/notifications/off/route.test.ts
// 通知オフ API の検証: 認証必須、オフで全トークンが空になり
// pushOptOut が立つこと、ポータルのミュートにも記録されること。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  subscribers: new Map<string, Record<string, unknown>>(),
  portalProfiles: new Map<string, Record<string, unknown>>(),
  verifyIdToken: vi.fn(),
  getEvent: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
  unsubscribeFromTopic: vi.fn(async (_tokens: string[], _topic: string) => ({})),
}));

vi.mock('@/lib/firebase-admin', () => ({
  authAdmin: { verifyIdToken: mocks.verifyIdToken },
  getAdminAccessToken: vi.fn(async () => 'access-token'),
  db: {
    collection: (name: string) => ({
      doc: (_eventId: string) => ({
        collection: (_sub: string) => ({
          doc: (id: string) => ({
            get: async () => {
              const data = mocks.subscribers.get(id);
              return { exists: Boolean(data), id, data: () => data };
            },
            update: async (patch: Record<string, unknown>) => {
              const current = mocks.subscribers.get(id);
              if (current) Object.assign(current, patch);
            },
            set: async (
              data: Record<string, unknown>,
              options?: { merge?: boolean },
            ) => {
              const current = options?.merge
                ? mocks.subscribers.get(id)
                : undefined;
              mocks.subscribers.set(id, { ...current, ...data });
            },
          }),
        }),
        // portalProfiles / memberAliases 等のトップレベル doc
        get: async () => {
          const data = mocks.portalProfiles.get(_eventId);
          return { exists: Boolean(data), data: () => data };
        },
        set: async (data: Record<string, unknown>) => {
          const current = mocks.portalProfiles.get(_eventId) ?? {};
          mocks.portalProfiles.set(_eventId, { ...current, ...data });
        },
      }),
    }),
  },
  messaging: {
    subscribeToTopic: vi.fn(async () => ({})),
    unsubscribeFromTopic: mocks.unsubscribeFromTopic,
  },
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));

import { POST } from './route';
import { memberIdForDevice } from '@/lib/event-coupon';

const EVENT_ID = 'event-1';
const MEMBER_ID = memberIdForDevice('device-1');

function request(token?: string) {
  return new Request(
    `http://localhost/api/events/${EVENT_ID}/notifications/off`,
    {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    },
  );
}

function params(eventId: string = EVENT_ID) {
  return { params: Promise.resolve({ eventId }) };
}

beforeEach(() => {
  mocks.subscribers.clear();
  mocks.portalProfiles.clear();
  mocks.verifyIdToken.mockReset();
  mocks.verifyIdToken.mockResolvedValue({ uid: 'device-1' });
  mocks.getEvent.mockReset();
  mocks.getEvent.mockResolvedValue({
    id: EVENT_ID,
    ownerUid: 'owner-1',
    status: 'live',
    defaultLocale: 'ja',
  });
  mocks.findOrganizerByOwnerUid.mockReset();
  mocks.findOrganizerByOwnerUid.mockResolvedValue(null);
  mocks.unsubscribeFromTopic.mockClear();
});

describe('通知オフ API', () => {
  it('認証が無ければ 401', async () => {
    const res = await POST(request(), params());
    expect(res.status).toBe(401);
  });

  it('オフにすると全トークンが空になり pushOptOut が立つ', async () => {
    mocks.subscribers.set(MEMBER_ID, {
      memberId: MEMBER_ID,
      fcmToken: 'token-2',
      fcmTokens: ['token-1', 'token-2'],
      lang: 'ja',
      admissionQrContent: 'qr-content',
    });
    const res = await POST(request('valid-token'), params());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, pushEnabled: false });
    // 全トークンを全言語のトピックから外す
    expect(mocks.unsubscribeFromTopic).toHaveBeenCalled();
    for (const call of mocks.unsubscribeFromTopic.mock.calls) {
      expect(call[0]).toEqual(['token-1', 'token-2']);
    }
    expect(mocks.subscribers.get(MEMBER_ID)?.fcmTokens).toEqual([]);
    expect(mocks.subscribers.get(MEMBER_ID)?.fcmToken).toBe('');
    expect(mocks.subscribers.get(MEMBER_ID)?.pushOptOut).toBe(true);
    // 入場用QRの保存内容は消さない
    expect(mocks.subscribers.get(MEMBER_ID)?.admissionQrContent).toBe('qr-content');
    // ポータルのミュート仕組みにも記録される
    expect(mocks.portalProfiles.get(MEMBER_ID)).toBeTruthy();
  });

  it('レコードが無くてもオフは成功し、オフ状態が記録される', async () => {
    const res = await POST(request('valid-token'), params());
    expect(res.status).toBe(200);
    expect(mocks.subscribers.get(MEMBER_ID)?.pushOptOut).toBe(true);
    expect(mocks.subscribers.get(MEMBER_ID)?.fcmTokens).toEqual([]);
  });

  it('イベントが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    // プロジェクトが引けない場合の認証は従来方式（電話番号）に倒れる
    mocks.verifyIdToken.mockResolvedValue({ phone_number: '+819012345678' });
    const res = await POST(request('valid-token'), params());
    expect(res.status).toBe(404);
  });
});
