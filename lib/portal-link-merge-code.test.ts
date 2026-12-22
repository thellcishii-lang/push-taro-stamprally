// lib/portal-link-merge-code.test.ts
// ポータル統合コード（分かれたポータルを1つにまとめる）の検証:
// - 発行（主案内の逆向き）: action: merge-code-issue を本家へ送り、
//   コードを受け取る。未連携は not-linked、未登録は not-registered
// - 入力（予備）: コードを本家へ送り（action: merge-code）、成功後に
//   タイルを明示追加として送り直す（統合先にタイルが入る）
// - コードが弾かれたらタイルは送らず failed。アプリ発行コードの
//   入力は wrong-direction
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const store = new Map<string, Record<string, any>>();
  function mergeInto(path: string, data: Record<string, any>) {
    const current = { ...(store.get(path) ?? {}) };
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        current[key] = { ...(current[key] ?? {}), ...value };
      } else {
        current[key] = value;
      }
    }
    store.set(path, current);
  }
  function makeDocRef(path: string): any {
    return {
      id: path.split('/').pop(),
      get: async () => ({
        exists: store.has(path),
        data: () => store.get(path),
      }),
      update: async (data: Record<string, any>) => mergeInto(path, data),
      set: async (data: Record<string, any>) => mergeInto(path, data),
      collection: (name: string) => ({
        doc: (id: string) => makeDocRef(`${path}/${name}/${id}`),
        where: () => ({ get: async () => ({ docs: [] }) }),
      }),
    };
  }
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => makeDocRef(`${name}/${id}`),
    }),
  };
  return { store, db };
});

vi.mock('./firebase-admin', () => ({
  db: fake.db,
  authAdmin: {},
}));
vi.mock('./event', () => ({
  EVENT_SUBCOLLECTIONS: { subscribers: 'subscribers', members: 'members' },
  jstDateString: () => '2026-12-22',
}));
vi.mock('./event-push', () => ({
  buildNotices: () => [],
  listCampaigns: async () => [],
}));
vi.mock('./event-coupon', () => ({
  listClaimsByMember: async () => [],
}));
vi.mock('./event-stamp', () => ({
  EVENT_FREE_COUPONS_COLLECTION: 'freeCoupons',
}));
vi.mock('./portal', () => ({
  countUnreadNotices: () => 0,
}));
vi.mock('./i18n', () => ({
  resolveLocale: () => 'ja',
}));
vi.mock('./app-origin', () => ({
  eventVisitorUrl: (eventId: string) => `https://example.com/e/${eventId}`,
}));
vi.mock('./special-site', () => ({
  HONKE_BASE_URL: 'https://push-taro.com',
}));

const { issuePortalMergeCode, redeemPortalMergeCode } = await import(
  './portal-link'
);

const event = {
  id: 'event-1',
  name: '神楽カレープロジェクト',
  siteIconUrl: '',
  themeColor: '#b45309',
  defaultLocale: 'ja',
} as Parameters<typeof redeemPortalMergeCode>[0];

const SUB_PATH = 'events/event-1/subscribers/member-1';
const fetchFn = vi.fn(async () => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true }),
}));

beforeEach(() => {
  fake.store.clear();
  fetchFn.mockClear();
  fetchFn.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true }),
  }));
  process.env['PORTAL_LINK_' + 'SECRET'] = 'test-value';
  vi.stubGlobal('fetch', fetchFn);
});

afterEach(() => {
  delete process.env['PORTAL_LINK_' + 'SECRET'];
  vi.unstubAllGlobals();
});

function sentBodies() {
  return fetchFn.mock.calls.map((call) =>
    JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
  );
}

describe('ポータル統合コードの入力', () => {
  it('コードを送り、成功後にタイルを送り直して merged', async () => {
    fake.store.set(SUB_PATH, {
      lang: 'ja',
      portalAddedAt: '2026-12-22T03:00:00.000Z',
    });
    await expect(
      redeemPortalMergeCode(event, 'member-1', 'ABCD-2345'),
    ).resolves.toBe('merged');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    const bodies = sentBodies();
    expect(bodies[0]).toEqual({
      action: 'merge-code',
      product: 'stamprally',
      identityKey: 'member-1',
      code: 'ABCD-2345',
    });
    expect(bodies[1]).toMatchObject({
      action: 'upsert',
      identityKey: 'member-1',
      destination: { destinationId: 'event-1' },
    });
  });

  it('未追加の人でも統合後にタイルが入り、追加済みの控えが付く', async () => {
    fake.store.set(SUB_PATH, { lang: 'ja' });
    await expect(
      redeemPortalMergeCode(event, 'member-1', 'ABCD-2345'),
    ).resolves.toBe('merged');
    expect(typeof fake.store.get(SUB_PATH)?.portalAddedAt).toBe('string');
  });

  it('コードが弾かれたらタイルを送らず failed', async () => {
    fake.store.set(SUB_PATH, { lang: 'ja' });
    fetchFn.mockImplementation(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ success: false, code: 'invalid' }),
    }));
    await expect(
      redeemPortalMergeCode(event, 'member-1', 'XXXX-9999'),
    ).resolves.toBe('failed');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fake.store.get(SUB_PATH)?.portalAddedAt).toBeUndefined();
  });

  it('未登録なら何も送らず not-registered', async () => {
    await expect(
      redeemPortalMergeCode(event, 'member-1', 'ABCD-2345'),
    ).resolves.toBe('not-registered');
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('ポータル統合コードの発行（逆向き・主案内）', () => {
  it('merge-code-issue を送り、コードを受け取る', async () => {
    fake.store.set(SUB_PATH, {
      lang: 'ja',
      portalAddedAt: '2026-12-22T03:00:00.000Z',
    });
    fetchFn.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        code: 'ABCD-2345',
        expiresAt: '2026-12-22T09:10:00.000Z',
      }),
    }));
    await expect(
      issuePortalMergeCode(event, 'member-1'),
    ).resolves.toEqual({
      status: 'issued',
      code: 'ABCD-2345',
      expiresAt: '2026-12-22T09:10:00.000Z',
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sentBodies()[0]).toEqual({
      action: 'merge-code-issue',
      product: 'stamprally',
      identityKey: 'member-1',
    });
  });

  it('本家側で未連携なら not-linked', async () => {
    fake.store.set(SUB_PATH, { lang: 'ja' });
    fetchFn.mockImplementation(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ success: false, code: 'not_linked' }),
    }));
    await expect(
      issuePortalMergeCode(event, 'member-1'),
    ).resolves.toEqual({ status: 'not-linked' });
  });

  it('未登録なら何も送らず not-registered', async () => {
    await expect(
      issuePortalMergeCode(event, 'member-1'),
    ).resolves.toEqual({ status: 'not-registered' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('アプリ発行コードを入力すると wrong-direction（タイルは送らない）', async () => {
    fake.store.set(SUB_PATH, { lang: 'ja' });
    fetchFn.mockImplementation(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ success: false, code: 'wrong_direction' }),
    }));
    await expect(
      redeemPortalMergeCode(event, 'member-1', 'ABCD-2345'),
    ).resolves.toBe('wrong-direction');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
