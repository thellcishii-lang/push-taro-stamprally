// lib/portal-notify-relay.test.ts
// 共通ポータルへの通知中継の検証: ボディ契約、シークレット未設定時の
// 無動作、配信中継先の選び方（連携控えあり・通知オフ除外）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildPortalNotifyBody,
  postPortalNotify,
  PORTAL_NOTIFY_API_URL,
} from './portal-notify-relay';

vi.mock('@/lib/firebase-admin', () => ({
  db: {
    collection: () => {
      throw new Error('シークレット未設定では Firestore を読まない');
    },
  },
  authAdmin: {},
  messaging: {},
}));

const { relayPortalNotification, relayBroadcastToPortal, selectPortalRelayRecipients } =
  await import('./portal-notify-relay');

beforeEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
});

afterEach(() => {
  delete process.env.PORTAL_LINK_SECRET;
  vi.restoreAllMocks();
});

describe('buildPortalNotifyBody / postPortalNotify', () => {
  it('本家の中継API契約どおりのボディを組み立てる', () => {
    expect(
      buildPortalNotifyBody('member-1', {
        title: 'チャットの返信',
        body: '新しい返信があります',
        destinationId: 'event-1',
        iconUrl: 'https://example.com/icon.png',
      }),
    ).toEqual({
      product: 'stamprally',
      identityKey: 'member-1',
      title: 'チャットの返信',
      body: '新しい返信があります',
      destinationId: 'event-1',
      iconUrl: 'https://example.com/icon.png',
    });
  });

  it('シークレット未設定では fetch を呼ばず false', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const result = await postPortalNotify(
      buildPortalNotifyBody('member-1', { title: 't', body: 'b' }),
      { fetchFn },
    );
    expect(result).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('シークレット設定時は中継APIへ契約どおり送る', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, status: 200 }));
    const result = await postPortalNotify(
      buildPortalNotifyBody('member-1', { title: 't', body: 'b', destinationId: 'event-1' }),
      { secret: 'test-secret', fetchFn },
    );
    expect(result).toBe(true);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe(PORTAL_NOTIFY_API_URL);
    expect(url).toBe('https://push-taro.com/api/portal/notify');
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      'x-portal-secret': 'test-secret',
    });
  });

  it('送信失敗でも例外を投げず false', async () => {
    const fetchFn = vi.fn(async () => ({ ok: false, status: 500 }));
    await expect(
      postPortalNotify(buildPortalNotifyBody('member-1', { title: 't', body: 'b' }), {
        secret: 'test-secret',
        fetchFn,
      }),
    ).resolves.toBe(false);
  });
});

describe('selectPortalRelayRecipients', () => {
  it('連携控えがあり通知オフでない購読者だけを選ぶ', () => {
    const recipients = selectPortalRelayRecipients(
      [
        { id: 'm1', data: { portalTileSnapshot: { unreadCount: 0 }, lang: 'en' } },
        { id: 'm2', data: { lang: 'ja' } },
        { id: 'm3', data: { portalTileSnapshot: {}, pushOptOut: true } },
        { id: 'm4', data: { portalTileSnapshot: {}, lang: 'xx' } },
      ],
      'ja',
    );
    expect(recipients).toEqual([
      { memberId: 'm1', locale: 'en' },
      { memberId: 'm4', locale: 'ja' },
    ]);
  });
});

describe('シークレット未設定では無動作', () => {
  it('relayPortalNotification は Firestore を読まず false', async () => {
    await expect(
      relayPortalNotification('member-1', { title: 't', body: 'b' }),
    ).resolves.toBe(false);
  });

  it('relayBroadcastToPortal は Firestore を読まず 0', async () => {
    await expect(
      relayBroadcastToPortal(
        {
          id: 'event-1',
          defaultLocale: 'ja',
          appIconUrl: '',
          siteIconUrl: null,
        } as any,
        () => ({ title: 't', body: 'b' }),
      ),
    ).resolves.toBe(0);
  });
});
