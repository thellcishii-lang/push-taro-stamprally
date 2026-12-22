// lib/member-chat-store.test.ts
// 参加者同士チャットの読み書き層テスト（フェイク Firestore）。
// - ペアのスレッドは1つに寄り、どちらから開いても同じになる
// - 発言は投稿時に翻訳を一緒に保存し、相手の未読が増える
// - つながり（参加ラリーの重なり）はポータル基盤の逆引きから引く
// - レート制限は問い合わせチャットと同じ判定を使う
import { beforeEach, describe, expect, it, vi } from 'vitest';

type DocData = Record<string, unknown>;

const fake = vi.hoisted(() => {
  const store = new Map<string, Map<string, DocData>>();
  let counter = 0;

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
  // ドット記法のキー（unreadByMember.<id> 等）を入れ子に展開する
  const expand = (data: DocData): DocData => {
    const out: DocData = {};
    for (const [key, value] of Object.entries(data)) {
      if (!key.includes('.')) {
        out[key] = value;
        continue;
      }
      const parts = key.split('.');
      let cursor = out;
      for (const part of parts.slice(0, -1)) {
        if (typeof cursor[part] !== 'object' || cursor[part] === null) {
          cursor[part] = {};
        }
        cursor = cursor[part] as DocData;
      }
      cursor[parts[parts.length - 1]] = value;
    }
    return out;
  };
  const mergeInto = (path: string, patch: DocData) => {
    const { colPath, id } = splitDoc(path);
    const current = colMap(colPath).get(id) ?? {};
    const expanded = expand(patch);
    const merged: DocData = { ...current };
    for (const [key, value] of Object.entries(expanded)) {
      if (
        typeof value === 'object' &&
        value !== null &&
        typeof merged[key] === 'object' &&
        merged[key] !== null
      ) {
        merged[key] = { ...(merged[key] as DocData), ...(value as DocData) };
      } else {
        merged[key] = value;
      }
    }
    colMap(colPath).set(id, merged);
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
      async update(patch: DocData) {
        mergeInto(path, patch);
      },
      async delete() {
        colMap(colPath).delete(id);
      },
      collection(name: string) {
        return makeCollectionRef(`${path}/${name}`);
      },
    };
  }

  interface Filter {
    field: string;
    op: string;
    value: unknown;
  }

  function makeQuery(
    colPath: string,
    filters: Filter[] = [],
    order?: { field: string; dir: string },
    limitN?: number,
  ): unknown {
    const matching = () => {
      let entries = [...colMap(colPath).entries()].filter(([, data]) =>
        filters.every((f) => {
          if (f.op === 'array-contains') {
            return Array.isArray(data[f.field]) &&
              (data[f.field] as unknown[]).includes(f.value);
          }
          return data[f.field] === f.value;
        }),
      );
      if (order) {
        entries = entries.sort((a, b) => {
          const av = String(a[1][order.field] ?? '');
          const bv = String(b[1][order.field] ?? '');
          return order.dir === 'desc'
            ? bv.localeCompare(av)
            : av.localeCompare(bv);
        });
      }
      if (limitN !== undefined) entries = entries.slice(0, limitN);
      return entries;
    };
    return {
      where(field: string, op: string, value: unknown) {
        return makeQuery(colPath, [...filters, { field, op, value }], order, limitN);
      },
      orderBy(field: string, dir: string = 'asc') {
        return makeQuery(colPath, filters, { field, dir }, limitN);
      },
      limit(n: number) {
        return makeQuery(colPath, filters, order, n);
      },
      get: async () => snapshotOf(colPath, matching()),
    };
  }

  function makeCollectionRef(path: string): unknown {
    return {
      ...(makeQuery(path) as Record<string, unknown>),
      doc(id?: string) {
        const docId = id ?? `auto-${++counter}`;
        return makeDocRef(`${path}/${docId}`);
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
        update: (ref: { path: string }, patch: DocData) =>
          ops.push(async () => mergeInto(ref.path, patch)),
        delete: (ref: { path: string }) =>
          ops.push(async () => {
            const { colPath, id } = splitDoc(ref.path);
            colMap(colPath).delete(id);
          }),
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
    runTransaction: async (
      fn: (tx: {
        get: (ref: { path: string }) => Promise<{
          exists: boolean;
          data: () => DocData | undefined;
        }>;
        set: (ref: { path: string }, data: DocData) => void;
      }) => Promise<unknown>,
    ) => {
      const writes: Array<[string, DocData]> = [];
      const tx = {
        get: async (ref: { path: string }) => {
          const { colPath, id } = splitDoc(ref.path);
          const data = colMap(colPath).get(id);
          return { exists: data !== undefined, data: () => data };
        },
        set: (ref: { path: string }, data: DocData) => {
          writes.push([ref.path, data]);
        },
      };
      const result = await fn(tx);
      for (const [path, data] of writes) {
        const { colPath, id } = splitDoc(path);
        colMap(colPath).set(id, { ...data });
      }
      return result;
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
    translateText: vi.fn(),
    sendPush: vi.fn(),
  };
});

vi.mock('./firebase-admin', () => ({
  db: fake.db,
  messaging: { send: fake.sendPush },
  authAdmin: {},
  getAdminAccessToken: async () => 'token',
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => '2027-01-01T10:00:00.000Z',
    increment: (n: number) => n,
    arrayUnion: (...values: unknown[]) => values,
    arrayRemove: (...values: unknown[]) => values,
  },
}));

vi.mock('firebase-admin/storage', () => ({
  getStorage: () => ({ bucket: () => ({}) }),
}));

vi.mock('./translate', () => ({
  translateText: fake.translateText,
  translateToLocale: async () => null,
  translateIntoLocales: async () => ({}),
  translateIntoLocale: async () => null,
}));

import {
  appendMemberChatMessage,
  consumeMemberChatPostQuota,
  findOrCreateMemberChatThread,
  findSharedEventIds,
  getMemberChatThread,
  listMemberChatMessages,
  listMemberChatThreadsForMember,
  markMemberChatThreadRead,
  notifyMemberOfFriendChat,
} from './member-chat-store';
import { memberPairThreadId } from './member-chat';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

beforeEach(() => {
  fake.clear();
  fake.sendPush.mockReset();
  fake.sendPush.mockResolvedValue('ok');
  fake.translateText.mockReset();
  fake.translateText.mockResolvedValue({
    ja: 'こんにちは',
    en: 'Hello',
    zh: '你好',
    ko: '안녕하세요',
  });
});

describe('findSharedEventIds（つながりの確認）', () => {
  it('ポータルの参加先の逆引きから重なりを引く', async () => {
    fake.seed('portalMembers', A, { eventIds: ['e1', 'e2'] });
    fake.seed('portalMembers', B, { eventIds: ['e2', 'e3'] });
    await expect(findSharedEventIds(A, B)).resolves.toEqual(['e2']);
    await expect(findSharedEventIds(A, C)).resolves.toEqual([]);
  });
});

describe('findOrCreateMemberChatThread', () => {
  it('ペアで1つに寄り、どちらから開いても同じスレッドになる', async () => {
    const first = await findOrCreateMemberChatThread({
      myIdentityKey: B,
      otherIdentityKey: A,
      sharedEventIds: ['e1'],
      names: { [A]: 'Aさん' },
    });
    expect(first.id).toBe(memberPairThreadId(A, B));
    expect(first.memberIds).toEqual([A, B]);
    const second = await findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: ['e1'],
      names: { [B]: 'Bさん' },
    });
    expect(second.id).toBe(first.id);
    expect(fake.count('memberChatThreads')).toBe(1);
    // 名前の控えは新しい値で更新される
    expect(second.names).toEqual({ [A]: 'Aさん', [B]: 'Bさん' });
  });
});

describe('発言の投稿と未読', () => {
  it('翻訳を一緒に保存し、相手の未読が増え、既読化で戻る', async () => {
    const thread = await findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: ['e1'],
      names: {},
    });
    const message = await appendMemberChatMessage(thread, {
      senderMemberId: A,
      text: 'こんにちは',
    });
    expect(message.translations.en).toBe('Hello');
    const after = await getMemberChatThread(thread.id);
    expect(after?.lastMessageText).toBe('こんにちは');
    expect(after?.lastSenderMemberId).toBe(A);
    expect(after?.unreadByMember[B]).toBe(1);

    const messages = await listMemberChatMessages(thread.id);
    expect(messages.map((m) => m.text)).toEqual(['こんにちは']);

    await markMemberChatThreadRead(thread.id, B);
    const read = await getMemberChatThread(thread.id);
    expect(read?.unreadByMember[B] ?? 0).toBe(0);
  });

  it('当事者でない発言は受けない', async () => {
    const thread = await findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: ['e1'],
      names: {},
    });
    await expect(
      appendMemberChatMessage(thread, { senderMemberId: C, text: 'x' }),
    ).rejects.toThrow();
  });

  it('一覧は自分のスレッドだけを返す', async () => {
    await findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: ['e1'],
      names: {},
    });
    await findOrCreateMemberChatThread({
      myIdentityKey: B,
      otherIdentityKey: C,
      sharedEventIds: ['e1'],
      names: {},
    });
    const mine = await listMemberChatThreadsForMember(A);
    expect(mine).toHaveLength(1);
    expect(mine[0].memberIds).toEqual([A, B]);
  });
});

describe('consumeMemberChatPostQuota（レート制限）', () => {
  it('上限までは通り、上限を超えると待つ', async () => {
    const first = await consumeMemberChatPostQuota(A);
    expect(first.allowed).toBe(true);
    fake.seed('memberChatRateLimits', A, {
      windowStartMs: Date.now(),
      count: 20,
    });
    const blocked = await consumeMemberChatPostQuota(A);
    expect(blocked.allowed).toBe(false);
  });
});

describe('notifyMemberOfFriendChat（友達チャットのプッシュ）', () => {
  async function threadAB() {
    return findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: ['e1', 'e2'],
      names: { [A]: 'あきら', [B]: 'ゆき' },
    });
  }

  it('共有ラリーの購読トークンへ送信者名と本文で送る', async () => {
    const thread = await threadAB();
    fake.seed('events/e1/subscribers', B, { fcmTokens: ['tok-b1'] });
    fake.seed('events/e2/subscribers', B, { fcmTokens: ['tok-b1', 'tok-b2'] });
    const delivered = await notifyMemberOfFriendChat(thread, A, {
      text: '明日行くね',
    });
    expect(delivered).toBe(true);
    // 同じトークンは重複送信しない
    expect(fake.sendPush).toHaveBeenCalledTimes(2);
    const first = fake.sendPush.mock.calls[0][0] as {
      token: string;
      data: Record<string, string>;
    };
    expect(first.data.title).toContain('あきら');
    expect(first.data.body).toBe('明日行くね');
    expect(first.data.url).toBe(`/e/e1/chat/member/${thread.id}`);
    expect(first.data.kind).toBe('friend-chat');
  });

  it('ポータルで通知オフのラリー分は送らない', async () => {
    const thread = await threadAB();
    fake.seed('events/e1/subscribers', B, { fcmTokens: ['tok-b1'] });
    fake.seed('events/e2/subscribers', B, { fcmTokens: ['tok-b2'] });
    fake.seed('portalProfiles', B, { mutedEventIds: ['e1'] });
    const delivered = await notifyMemberOfFriendChat(thread, A, {
      text: 'こんにちは',
    });
    expect(delivered).toBe(true);
    expect(fake.sendPush).toHaveBeenCalledTimes(1);
    expect(
      (fake.sendPush.mock.calls[0][0] as { token: string }).token,
    ).toBe('tok-b2');
  });

  it('全部オフ・通知オフでは送らない', async () => {
    const thread = await threadAB();
    fake.seed('events/e1/subscribers', B, {
      fcmTokens: ['tok-b1'],
      pushOptOut: true,
    });
    fake.seed('events/e2/subscribers', B, { fcmTokens: ['tok-b2'] });
    fake.seed('portalProfiles', B, { mutedEventIds: ['e2'] });
    await expect(
      notifyMemberOfFriendChat(thread, A, { text: 'こんにちは' }),
    ).resolves.toBe(false);
    expect(fake.sendPush).not.toHaveBeenCalled();
  });

  it('作成時の共有イベント控えが空でも、送信時に引き直して送る', async () => {
    const thread = await findOrCreateMemberChatThread({
      myIdentityKey: A,
      otherIdentityKey: B,
      sharedEventIds: [],
      names: { [A]: 'あきら', [B]: 'ゆき' },
    });
    fake.seed('portalMembers', A, { eventIds: ['e1'] });
    fake.seed('portalMembers', B, { eventIds: ['e1'] });
    fake.seed('events/e1/subscribers', B, { fcmTokens: ['tok-b1'] });
    const delivered = await notifyMemberOfFriendChat(thread, A, {
      text: 'こんにちは',
    });
    expect(delivered).toBe(true);
    expect(fake.sendPush).toHaveBeenCalledTimes(1);
    expect(
      (fake.sendPush.mock.calls[0][0] as { token: string }).token,
    ).toBe('tok-b1');
  });

  it('無効トークンは購読レコードから外す', async () => {
    const thread = await threadAB();
    fake.seed('events/e1/subscribers', B, {
      fcmTokens: ['dead', 'alive'],
      fcmToken: 'alive',
    });
    fake.sendPush.mockImplementation(async (msg: { token: string }) => {
      if (msg.token === 'dead') {
        throw { code: 'messaging/registration-token-not-registered' };
      }
      return 'ok';
    });
    const delivered = await notifyMemberOfFriendChat(thread, A, {
      text: 'こんにちは',
    });
    expect(delivered).toBe(true);
    const stored = fake.getDoc(`events/e1/subscribers/${B}`);
    expect(stored?.fcmToken).toBe('alive');
    // フェイクのマージが配列をオブジェクト化するため、値の集合で見る
    expect(Object.values(stored?.fcmTokens ?? {})).not.toContain('dead');
  });
});
