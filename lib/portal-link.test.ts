import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const freeCoupons: { memberId: string; status: string }[] = [];
  const subscribers = new Map<string, Record<string, unknown>>();
  const setCalls: {
    eventId: string;
    memberId: string;
    data: Record<string, unknown>;
  }[] = [];

  const db = {
    collection: (name: string) => {
      if (name !== 'events') throw new Error(`unexpected collection ${name}`);
      return {
        doc: (eventId: string) => ({
          collection: (sub: string) => {
            if (sub === 'freeCoupons') {
              return {
                where: (_field: string, _op: string, value: string) => ({
                  get: async () => ({
                    docs: freeCoupons
                      .filter((d) => d.memberId === value)
                      .map((d) => ({ data: () => ({ ...d }) })),
                  }),
                }),
              };
            }
            return {
              doc: (memberId: string) => ({
                get: async () => {
                  const data = subscribers.get(`${eventId}/${memberId}`);
                  return { exists: data !== undefined, data: () => data };
                },
                set: async (data: Record<string, unknown>) => {
                  setCalls.push({ eventId, memberId, data });
                  const key = `${eventId}/${memberId}`;
                  subscribers.set(key, {
                    ...(subscribers.get(key) ?? {}),
                    ...data,
                  });
                },
              }),
              get: async () => ({
                docs: [...subscribers.keys()]
                  .filter((k) => k.startsWith(`${eventId}/`))
                  .map((k) => ({ id: k.slice(eventId.length + 1) })),
              }),
            };
          },
        }),
      };
    },
  };

  return {
    freeCoupons,
    subscribers,
    setCalls,
    db,
    listCampaigns: vi.fn(),
    buildNotices: vi.fn(),
    listClaimsByMember: vi.fn(),
  };
});

vi.mock('./firebase-admin', () => ({ db: mocks.db, authAdmin: {} }));
vi.mock('./event-push', () => ({
  listCampaigns: mocks.listCampaigns,
  buildNotices: mocks.buildNotices,
}));
vi.mock('./event-coupon', () => ({
  listClaimsByMember: mocks.listClaimsByMember,
}));
vi.mock('./event-stamp', () => ({
  EVENT_FREE_COUPONS_COLLECTION: 'freeCoupons',
}));
vi.mock('./portal', () => ({
  countUnreadNotices: (
    notices: { sentAt: string | null }[],
    lastSeenAt: string | null,
  ) => {
    if (!lastSeenAt) return notices.length;
    return notices.filter((n) => (n.sentAt ?? '') > lastSeenAt).length;
  },
}));

import {
  PORTAL_LINK_API_URL,
  buildUnifiedPortalSessionUrl,
  buildUnifiedPortalTile,
  addParticipationToPortal,
  computeMemberBadgeCounts,
  getPortalAddedState,
  isParticipationAddedToPortal,
  isPortalTileSnapshotFresh,
  isSameUnifiedPortalTile,
  listUnifiedPortalMemberIds,
  portalLinkSecret,
  removeUnifiedPortalTile,
  removeUnifiedPortalTilesForMembers,
  syncUnifiedPortalTile,
  upsertUnifiedPortalTile,
  type UnifiedPortalTile,
} from './portal-link';
import { jstDateString, type EventConfig } from './event';

const ENV = { PORTAL_LINK_SECRET: 'test-secret' };

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

function fakeFetch(status = 200) {
  const calls: RecordedCall[] = [];
  const impl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ success: status < 300 }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { impl, calls };
}

const TILE: UnifiedPortalTile = {
  destinationId: 'ev1',
  name: 'テストラリー',
  iconUrl: 'https://example.com/icon.png',
  themeColor: '#2456a6',
  url: 'https://example.com/e/ev1',
  unreadCount: 2,
  couponCount: 3,
};

const EVENT = {
  name: 'テストラリー',
  themeColor: '#2456a6',
  siteIconUrl: 'https://example.com/icon.png',
  defaultLocale: 'ja',
} as unknown as EventConfig;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.freeCoupons.length = 0;
  mocks.subscribers.clear();
  mocks.setCalls.length = 0;
  mocks.listCampaigns.mockResolvedValue([]);
  mocks.buildNotices.mockReturnValue([]);
  mocks.listClaimsByMember.mockResolvedValue([]);
});

describe('portalLinkSecret', () => {
  it('未設定・空白なら null、設定されていれば前後の空白を除いて返す', () => {
    expect(portalLinkSecret({})).toBeNull();
    expect(portalLinkSecret({ PORTAL_LINK_SECRET: '  ' })).toBeNull();
    expect(portalLinkSecret({ PORTAL_LINK_SECRET: ' abc ' })).toBe('abc');
  });
});

describe('buildUnifiedPortalSessionUrl', () => {
  it('本家のセッション発行へ product と本人キーを付ける', () => {
    expect(buildUnifiedPortalSessionUrl('member-1')).toBe(
      'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1',
    );
  });

  it('1タップ追加の遷移では added_destination も付ける', () => {
    expect(
      buildUnifiedPortalSessionUrl('member-1', {
        addedDestinationId: 'ev1',
      }),
    ).toBe(
      'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1&added_destination=ev1',
    );
  });
});

describe('buildUnifiedPortalTile / isSameUnifiedPortalTile', () => {
  it('タイルは来場者ページの絶対 URL で組み立てる', () => {
    const tile = buildUnifiedPortalTile({
      eventId: 'ev1',
      name: 'テストラリー',
      iconUrl: '',
      themeColor: null,
      unreadCount: 1,
      couponCount: 0,
    });
    expect(tile.destinationId).toBe('ev1');
    expect(tile.url.endsWith('/e/ev1')).toBe(true);
    expect(tile.themeColor).toBeNull();
  });

  it('控えとの比較は全項目一致のときだけ true', () => {
    expect(isSameUnifiedPortalTile({ ...TILE }, TILE)).toBe(true);
    expect(isSameUnifiedPortalTile({ ...TILE, unreadCount: 9 }, TILE)).toBe(
      false,
    );
    expect(isSameUnifiedPortalTile(null, TILE)).toBe(false);
    expect(isSameUnifiedPortalTile('x', TILE)).toBe(false);
  });

  it('isPortalTileSnapshotFresh は内容が同じでも送信日が今日でなければ false', () => {
    expect(
      isPortalTileSnapshotFresh(
        { ...TILE, syncedDate: '2026-12-20' },
        TILE,
        '2026-12-21',
      ),
    ).toBe(false);
    expect(
      isPortalTileSnapshotFresh(
        { ...TILE, syncedDate: '2026-12-21' },
        TILE,
        '2026-12-21',
      ),
    ).toBe(true);
    // 旧控え（syncedDate なし）は送り直しになる
    expect(isPortalTileSnapshotFresh({ ...TILE }, TILE, '2026-12-21')).toBe(
      false,
    );
    // 内容が違えば送信日が今日でも false
    expect(
      isPortalTileSnapshotFresh(
        { ...TILE, unreadCount: 9, syncedDate: '2026-12-21' },
        TILE,
        '2026-12-21',
      ),
    ).toBe(false);
  });
});

describe('upsertUnifiedPortalTile / removeUnifiedPortalTile', () => {
  it('upsert は契約どおりの URL・ヘッダー・ボディで送る', async () => {
    const { impl, calls } = fakeFetch();
    const ok = await upsertUnifiedPortalTile('member-1', TILE, {
      fetchImpl: impl,
      env: ENV,
    });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(PORTAL_LINK_API_URL);
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['x-portal-secret']).toBe('test-secret');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      action: 'upsert',
      product: 'stamprally',
      identityKey: 'member-1',
      destination: TILE,
    });
  });

  it('remove は destinationId だけを送る', async () => {
    const { impl, calls } = fakeFetch();
    const ok = await removeUnifiedPortalTile('member-1', 'ev1', {
      fetchImpl: impl,
      env: ENV,
    });
    expect(ok).toBe(true);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      action: 'remove',
      product: 'stamprally',
      identityKey: 'member-1',
      destinationId: 'ev1',
    });
  });

  it('シークレット未設定なら何も送らず false', async () => {
    const { impl, calls } = fakeFetch();
    const ok = await upsertUnifiedPortalTile('member-1', TILE, {
      fetchImpl: impl,
      env: {},
    });
    expect(ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('API がエラーを返したら false（例外にしない）', async () => {
    const { impl } = fakeFetch(500);
    const ok = await upsertUnifiedPortalTile('member-1', TILE, {
      fetchImpl: impl,
      env: ENV,
    });
    expect(ok).toBe(false);
  });
});

describe('computeMemberBadgeCounts', () => {
  it('未読は最終確認時刻より後のお知らせ、クーポンは取得済み＋有効なフリークーポン', async () => {
    mocks.buildNotices.mockReturnValue([
      { sentAt: '2026-01-02T00:00:00.000Z' },
      { sentAt: '2025-12-31T00:00:00.000Z' },
    ]);
    mocks.listClaimsByMember.mockResolvedValue([
      { status: 'claimed' },
      { status: 'used' },
      { status: 'claimed' },
    ]);
    mocks.freeCoupons.push(
      { memberId: 'member-1', status: 'active' },
      { memberId: 'member-1', status: 'used' },
      { memberId: 'member-2', status: 'active' },
    );
    const counts = await computeMemberBadgeCounts('ev1', 'member-1', EVENT, {
      lang: 'ja',
      lastNoticeSeenAt: '2026-01-01T00:00:00.000Z',
    });
    expect(counts).toEqual({ unreadCount: 1, couponCount: 3 });
  });
});

describe('isParticipationAddedToPortal（追加済み判定）', () => {
  it('portalAddedAt があれば追加済み', () => {
    expect(
      isParticipationAddedToPortal({
        portalAddedAt: '2026-12-22T03:00:00.000Z',
      }),
    ).toBe(true);
  });

  it('自動同期時代のタイル控えがあれば追加済み', () => {
    expect(
      isParticipationAddedToPortal({
        portalTileSnapshot: { destinationId: 'ev1', url: '/e/ev1' },
      }),
    ).toBe(true);
  });

  it('控えが無ければ未追加', () => {
    expect(isParticipationAddedToPortal({})).toBe(false);
    expect(isParticipationAddedToPortal(null)).toBe(false);
    expect(isParticipationAddedToPortal(undefined)).toBe(false);
    expect(isParticipationAddedToPortal({ portalAddedAt: '  ' })).toBe(false);
    expect(
      isParticipationAddedToPortal({ portalTileSnapshot: { name: 'x' } }),
    ).toBe(false);
  });
});

describe('syncUnifiedPortalTile', () => {
  it('未追加の人は自動同期ではタイルを送らない', async () => {
    const { impl, calls } = fakeFetch();
    await expect(
      syncUnifiedPortalTile({
        eventId: 'ev1',
        memberId: 'member-1',
        event: EVENT,
        subscriberData: { lang: 'ja' },
        deps: { fetchImpl: impl, env: ENV },
        force: true,
      }),
    ).resolves.toBe(false);
    expect(calls).toHaveLength(0);
    expect(mocks.setCalls).toHaveLength(0);
  });

  it('明示追加で初めて送信して控えと portalAddedAt を書く。控えと同じなら再送しない', async () => {
    const { impl, calls } = fakeFetch();
    const deps = { fetchImpl: impl, env: ENV };
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: { lang: 'ja' },
      deps,
      force: true,
      explicitAdd: true,
    });
    expect(typeof mocks.setCalls[0].data.portalAddedAt).toBe('string');
    expect(calls).toHaveLength(1);
    expect(mocks.setCalls).toHaveLength(1);
    const snapshot = mocks.setCalls[0].data.portalTileSnapshot as
      | UnifiedPortalTile
      | undefined;
    expect(snapshot?.destinationId).toBe('ev1');

    // 控えが購読者レコードに入った状態で再度同期しても送らない
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: { lang: 'ja', portalTileSnapshot: snapshot },
      deps,
    });
    expect(calls).toHaveLength(1);
    expect(mocks.setCalls).toHaveLength(1);
  });

  it('バッジ数が変わったら再送する', async () => {
    const { impl, calls } = fakeFetch();
    mocks.listClaimsByMember.mockResolvedValue([{ status: 'claimed' }]);
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: {
        lang: 'ja',
        portalTileSnapshot: { ...TILE, unreadCount: 0, couponCount: 0 },
      },
      deps: { fetchImpl: impl, env: ENV },
    });
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.destination.couponCount).toBe(1);
  });

  it('内容が同じでも送信日が今日でなければ送り直し、控えの日を更新する', async () => {
    const { impl, calls } = fakeFetch();
    const todayJst = jstDateString(new Date());
    const yesterdayJst = jstDateString(
      new Date(Date.now() - 24 * 60 * 60 * 1000),
    );
    // 同期で組み立てられるタイルと同じ内容の控え（バッジは 0 / 0）
    const sameTile = buildUnifiedPortalTile({
      eventId: 'ev1',
      name: EVENT.name,
      iconUrl: EVENT.siteIconUrl ?? '',
      themeColor: EVENT.themeColor,
      unreadCount: 0,
      couponCount: 0,
    });
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: {
        lang: 'ja',
        portalTileSnapshot: { ...sameTile, syncedDate: yesterdayJst },
      },
      deps: { fetchImpl: impl, env: ENV },
    });
    expect(calls).toHaveLength(1);
    const snapshot = mocks.setCalls[0].data.portalTileSnapshot as Record<
      string,
      unknown
    >;
    expect(snapshot.syncedDate).toBe(todayJst);

    // 今日の控えなら送らない
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: {
        lang: 'ja',
        portalTileSnapshot: { ...sameTile, syncedDate: todayJst },
      },
      deps: { fetchImpl: impl, env: ENV },
    });
    expect(calls).toHaveLength(1);
  });

  it('明示追加（addParticipationToPortal）で送って控えを残し、2回目は already-added', async () => {
    const { impl, calls } = fakeFetch();
    const event = { ...EVENT, id: 'ev1' } as EventConfig;
    mocks.subscribers.set('ev1/member-1', { lang: 'ja' });
    await expect(
      getPortalAddedState('ev1', 'member-1'),
    ).resolves.toEqual({ registered: true, added: false });
    await expect(
      addParticipationToPortal(event, 'member-1', {
        fetchImpl: impl,
        env: ENV,
      }),
    ).resolves.toBe('added');
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toMatchObject({
      action: 'upsert',
      product: 'stamprally',
      identityKey: 'member-1',
      destination: { destinationId: 'ev1' },
    });
    await expect(
      getPortalAddedState('ev1', 'member-1'),
    ).resolves.toEqual({ registered: true, added: true });
    await expect(
      addParticipationToPortal(event, 'member-1', {
        fetchImpl: impl,
        env: ENV,
      }),
    ).resolves.toBe('already-added');
  });

  it('未登録は追加できず、送信失敗では控えを付けない', async () => {
    const event = { ...EVENT, id: 'ev1' } as EventConfig;
    const { impl } = fakeFetch();
    await expect(
      addParticipationToPortal(event, 'member-1', {
        fetchImpl: impl,
        env: ENV,
      }),
    ).resolves.toBe('not-registered');
    await expect(
      getPortalAddedState('ev1', 'member-1'),
    ).resolves.toEqual({ registered: false, added: false });

    mocks.subscribers.set('ev1/member-1', { lang: 'ja' });
    const failing = fakeFetch(500);
    await expect(
      addParticipationToPortal(event, 'member-1', {
        fetchImpl: failing.impl,
        env: ENV,
      }),
    ).resolves.toBe('failed');
    await expect(
      getPortalAddedState('ev1', 'member-1'),
    ).resolves.toEqual({ registered: true, added: false });
  });

  it('未設定・未登録なら何もしない', async () => {
    const { impl, calls } = fakeFetch();
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: { lang: 'ja' },
      deps: { fetchImpl: impl, env: {} },
    });
    await syncUnifiedPortalTile({
      eventId: 'ev1',
      memberId: 'member-1',
      event: EVENT,
      subscriberData: undefined,
      deps: { fetchImpl: impl, env: ENV },
    });
    expect(calls).toHaveLength(0);
    expect(mocks.setCalls).toHaveLength(0);
  });
});

describe('プロジェクト削除時のタイル消し', () => {
  it('参加者の memberId を集めて、全員分 remove を送る', async () => {
    mocks.subscribers.set('ev1/member-1', {});
    mocks.subscribers.set('ev1/member-2', {});
    mocks.subscribers.set('ev2/member-9', {});
    const ids = await listUnifiedPortalMemberIds('ev1', { env: ENV });
    expect(ids.sort()).toEqual(['member-1', 'member-2']);

    const { impl, calls } = fakeFetch();
    await removeUnifiedPortalTilesForMembers('ev1', ids, {
      fetchImpl: impl,
      env: ENV,
    });
    expect(calls).toHaveLength(2);
    const bodies = calls.map((c) => JSON.parse(String(c.init?.body)));
    expect(bodies.map((b) => b.identityKey).sort()).toEqual([
      'member-1',
      'member-2',
    ]);
    expect(bodies.every((b) => b.action === 'remove')).toBe(true);
  });

  it('未設定なら参加者を集めない', async () => {
    mocks.subscribers.set('ev1/member-1', {});
    await expect(listUnifiedPortalMemberIds('ev1', { env: {} })).resolves.toEqual(
      [],
    );
  });
});
