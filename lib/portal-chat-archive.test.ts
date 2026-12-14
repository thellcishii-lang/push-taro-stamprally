// lib/portal-chat-archive.test.ts
// 終了処理でのチャット保持テスト（フェイク Firestore）。
// - ポータル連携済み（ポータルプロフィールあり）の本人の問い合わせ
//   チャットだけが portalChatThreads へ写って残り、元は消える
// - 連携していない本人のスレッド・参加店↔主催者には触れない
// - 予算を使い切ったら exhausted で、呼び出し側は全消しを始めない
import { beforeEach, describe, expect, it, vi } from 'vitest';

type DocData = Record<string, unknown>;

const fake = vi.hoisted(() => {
  const store = new Map<string, Map<string, DocData>>();

  const colMap = (path: string) => {
    let c = store.get(path);
    if (!c) {
      c = new Map();
      store.set(path, c);
    }
    return c;
  };
  const splitDoc = (path: string) => {
    const idx = path.lastIndexOf('/');
    return { colPath: path.slice(0, idx), id: path.slice(idx + 1) };
  };

  function snapshotOf(colPath: string, entries: Array<[string, DocData]>) {
    return {
      empty: entries.length === 0,
      size: entries.length,
      docs: entries.map(([id, data]) => ({
        id,
        ref: makeDocRef(`${colPath}/${id}`),
        data: () => data,
      })),
    };
  }

  function makeDocRef(path: string): unknown {
    const { colPath, id } = splitDoc(path);
    return {
      id,
      path,
      async get() {
        const data = colMap(colPath).get(id);
        return {
          exists: data !== undefined,
          id,
          ref: makeDocRef(path),
          data: () => data,
        };
      },
      async set(data: DocData) {
        colMap(colPath).set(id, { ...data });
      },
      async update(data: DocData) {
        const current = colMap(colPath).get(id) ?? {};
        colMap(colPath).set(id, { ...current, ...data });
      },
      async delete() {
        colMap(colPath).delete(id);
      },
      collection(name: string) {
        return makeCollectionRef(`${path}/${name}`);
      },
    };
  }

  function makeQuery(
    colPath: string,
    filter?: { field: string; value: unknown },
    limitN?: number,
  ): unknown {
    const matching = () => {
      let entries = [...colMap(colPath).entries()].filter(
        ([, data]) => !filter || data[filter.field] === filter.value,
      );
      if (limitN !== undefined) entries = entries.slice(0, limitN);
      return entries;
    };
    return {
      where(field: string, _op: string, value: unknown) {
        return makeQuery(colPath, { field, value }, limitN);
      },
      limit(n: number) {
        return makeQuery(colPath, filter, n);
      },
      get: async () => snapshotOf(colPath, matching()),
    };
  }

  function makeCollectionRef(path: string): unknown {
    return {
      ...(makeQuery(path) as Record<string, unknown>),
      doc(id: string) {
        return makeDocRef(`${path}/${id}`);
      },
    };
  }

  const db = {
    collection: (path: string) => makeCollectionRef(path),
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        set: (ref: { path: string }, data: DocData) =>
          ops.push(async () => {
            const { colPath, id } = splitDoc(ref.path);
            colMap(colPath).set(id, { ...data });
          }),
        delete: (ref: { path: string }) =>
          ops.push(async () => {
            const { colPath, id } = splitDoc(ref.path);
            colMap(colPath).delete(id);
          }),
        update: (ref: { path: string }, data: DocData) =>
          ops.push(async () => {
            const { colPath, id } = splitDoc(ref.path);
            const current = colMap(colPath).get(id) ?? {};
            colMap(colPath).set(id, { ...current, ...data });
          }),
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
  };

  return {
    db,
    clear: () => store.clear(),
    seed: (colPath: string, id: string, data: DocData) => {
      colMap(colPath).set(id, { ...data });
    },
    getDoc: (docPath: string) => {
      const { colPath, id } = splitDoc(docPath);
      return colMap(colPath).get(id);
    },
    count: (colPath: string) => colMap(colPath).size,
  };
});

vi.mock('./firebase-admin', () => ({
  db: fake.db,
  messaging: {},
  authAdmin: {},
  getAdminAccessToken: async () => 'token',
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => '2027-01-31T15:00:00.000Z',
    increment: (n: number) => n,
    arrayUnion: (...values: unknown[]) => values,
    arrayRemove: (...values: unknown[]) => values,
  },
}));

vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({ bucket: () => ({}) }),
}));

import {
  archivePortalLinkedEventChats,
  isPortalLinkedMember,
  listPortalChatMessages,
  listPortalChatThreadsForMember,
  markPortalChatThreadRead,
} from './portal-chat-archive';
import type { EventConfig } from './event';

const EVENT_ID = 'ev-1';
const LINKED = 'a'.repeat(64);
const UNLINKED = 'b'.repeat(64);

const event = {
  id: EVENT_ID,
  name: '飯能神社',
} as unknown as EventConfig;

function seedThread(
  id: string,
  data: DocData,
  messages: Array<[string, DocData]> = [],
) {
  fake.seed(`events/${EVENT_ID}/chatThreads`, id, data);
  for (const [messageId, message] of messages) {
    fake.seed(
      `events/${EVENT_ID}/chatThreads/${id}/messages`,
      messageId,
      message,
    );
  }
}

const threadBase = {
  status: 'open',
  memberName: '参加者',
  exhibitorId: null,
  lastMessageText: 'ありがとうございました',
  lastSender: 'member',
  lastMessageAt: '2027-01-03T10:00:00.000Z',
  unreadForMember: 0,
  unreadForOrganizer: 1,
  unreadForExhibitor: 0,
  createdAt: '2027-01-01T09:00:00.000Z',
  updatedAt: '2027-01-03T10:00:00.000Z',
};

beforeEach(() => {
  fake.clear();
  fake.seed('portalProfiles', LINKED, { name: 'ポータル名' });
  seedThread(
    't-linked',
    { ...threadBase, pairType: 'member-organizer', memberId: LINKED },
    [
      ['m1', { sender: 'member', text: 'よろしくお願いします' }],
      ['m2', { sender: 'organizer', text: '承知しました' }],
    ],
  );
  seedThread('t-unlinked', {
    ...threadBase,
    pairType: 'member-organizer',
    memberId: UNLINKED,
  });
  seedThread('t-exhibitor-organizer', {
    ...threadBase,
    pairType: 'exhibitor-organizer',
    memberId: null,
    exhibitorId: 'shop-1',
  });
});

describe('isPortalLinkedMember', () => {
  it('ポータルプロフィールがある本人だけが連携済み', async () => {
    await expect(isPortalLinkedMember(LINKED)).resolves.toBe(true);
    await expect(isPortalLinkedMember(UNLINKED)).resolves.toBe(false);
  });
});

describe('archivePortalLinkedEventChats', () => {
  it('連携済みの本人のスレッドだけを写して残し、元を消す', async () => {
    const result = await archivePortalLinkedEventChats(event, 100);
    expect(result).toEqual({ archived: 1, exhausted: false });

    // 控えがトップレベルにでき、発言も写っている
    const kept = fake.getDoc('portalChatThreads/t-linked');
    expect(kept?.memberId).toBe(LINKED);
    expect(kept?.eventId).toBe(EVENT_ID);
    expect(kept?.eventName).toBe('飯能神社');
    expect(fake.count('portalChatThreads/t-linked/messages')).toBe(2);

    // 元のスレッドと発言は消えている
    expect(fake.getDoc(`events/${EVENT_ID}/chatThreads/t-linked`)).toBeUndefined();
    expect(fake.count(`events/${EVENT_ID}/chatThreads/t-linked/messages`)).toBe(0);

    // 連携していない本人・参加店↔主催者には触れない
    expect(fake.getDoc(`events/${EVENT_ID}/chatThreads/t-unlinked`)).toBeDefined();
    expect(
      fake.getDoc(`events/${EVENT_ID}/chatThreads/t-exhibitor-organizer`),
    ).toBeDefined();
    expect(fake.count('portalChatThreads')).toBe(1);
  });

  it('予算が尽きたら exhausted で止まり、残りは次の機会に回る', async () => {
    seedThread('t-linked-2', {
      ...threadBase,
      pairType: 'member-exhibitor',
      memberId: LINKED,
      exhibitorId: 'shop-1',
    });
    fake.seed(`events/${EVENT_ID}/exhibitors`, 'shop-1', {
      name: '甘酒茶屋',
    });
    const result = await archivePortalLinkedEventChats(event, 1);
    expect(result.archived).toBe(1);
    expect(result.exhausted).toBe(true);
    // まだ元のラリー側に連携済みのスレッドが残っている
    expect(fake.count(`events/${EVENT_ID}/chatThreads`)).toBe(3);
  });

  it('参加店ペアは参加店名の控えを付けて残す', async () => {
    fake.seed(`events/${EVENT_ID}/exhibitors`, 'shop-1', {
      name: '甘酒茶屋',
    });
    seedThread('t-linked-shop', {
      ...threadBase,
      pairType: 'member-exhibitor',
      memberId: LINKED,
      exhibitorId: 'shop-1',
    });
    await archivePortalLinkedEventChats(event, 100);
    const kept = fake.getDoc('portalChatThreads/t-linked-shop');
    expect(kept?.exhibitorName).toBe('甘酒茶屋');
    expect(kept?.pairType).toBe('member-exhibitor');
  });

  it('保持した控えの発言を読めて、開くと未読が消える', async () => {
    await archivePortalLinkedEventChats(event, 100, {
      deleteOriginals: false,
    });
    fake.seed('portalChatThreads/t-linked/messages', 'm3', {
      sender: 'member',
      text: '後から足した発言',
      createdAt: '2027-01-04T10:00:00.000Z',
    });
    await expect(listPortalChatMessages('t-linked')).resolves.toMatchObject([
      { id: 'm1', sender: 'member', text: 'よろしくお願いします' },
      { id: 'm2', sender: 'organizer', text: '承知しました' },
      { id: 'm3', sender: 'member', text: '後から足した発言' },
    ]);

    fake.seed('portalChatThreads', 't-linked', {
      ...fake.getDoc('portalChatThreads/t-linked'),
      unreadForMember: 2,
    });
    await markPortalChatThreadRead('t-linked');
    expect(fake.getDoc('portalChatThreads/t-linked')?.unreadForMember).toBe(0);
  });

  it('保持した控えは本人キーで一覧できる', async () => {
    await archivePortalLinkedEventChats(event, 100);
    const list = await listPortalChatThreadsForMember(LINKED);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('t-linked');
    await expect(listPortalChatThreadsForMember(UNLINKED)).resolves.toEqual(
      [],
    );
  });
});
