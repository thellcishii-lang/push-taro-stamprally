// lib/member-friend-store.test.ts
// 参加者同士の友達関係の読み書き層テスト（フェイク Firestore）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

type DocData = Record<string, unknown>;

const fake = vi.hoisted(() => {
  const store = new Map<string, Map<string, DocData>>();
  let counter = 0;
  const colMap = (path: string) => {
    let col = store.get(path);
    if (!col) {
      col = new Map();
      store.set(path, col);
    }
    return col;
  };
  const splitDoc = (path: string) => {
    const idx = path.lastIndexOf('/');
    return { colPath: path.slice(0, idx), id: path.slice(idx + 1) };
  };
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
  const writeDoc = (path: string, data: DocData, merge = false) => {
    const { colPath, id } = splitDoc(path);
    const current = merge ? (colMap(colPath).get(id) ?? {}) : {};
    colMap(colPath).set(id, { ...current, ...expand(data) });
  };
  const deleteDoc = (path: string) => {
    const { colPath, id } = splitDoc(path);
    colMap(colPath).delete(id);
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
      async set(data: DocData, options?: { merge?: boolean }) {
        writeDoc(path, data, options?.merge === true);
      },
      async update(patch: DocData) {
        writeDoc(path, patch, true);
      },
      async delete() {
        deleteDoc(path);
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
    limitN?: number,
  ): unknown {
    const matching = () => {
      const entries = [...colMap(colPath).entries()].filter(([, data]) =>
        filters.every((filter) =>
          filter.op === 'array-contains'
            ? Array.isArray(data[filter.field]) &&
              (data[filter.field] as unknown[]).includes(filter.value)
            : data[filter.field] === filter.value,
        ),
      );
      return limitN === undefined ? entries : entries.slice(0, limitN);
    };
    return {
      where(field: string, op: string, value: unknown) {
        return makeQuery(colPath, [...filters, { field, op, value }], limitN);
      },
      orderBy() {
        return makeQuery(colPath, filters, limitN);
      },
      limit(n: number) {
        return makeQuery(colPath, filters, n);
      },
      get: async () => snapshotOf(colPath, matching()),
    };
  }
  function makeCollectionRef(path: string): unknown {
    return {
      ...(makeQuery(path) as Record<string, unknown>),
      doc(id?: string) {
        return makeDocRef(`${path}/${id ?? `auto-${++counter}`}`);
      },
    };
  }
  const db = {
    collection: (path: string) => makeCollectionRef(path),
    batch() {
      const ops: Array<() => void> = [];
      return {
        set: (
          ref: { path: string },
          data: DocData,
          options?: { merge?: boolean },
        ) => ops.push(() => writeDoc(ref.path, data, options?.merge)),
        update: (ref: { path: string }, patch: DocData) =>
          ops.push(() => writeDoc(ref.path, patch, true)),
        delete: (ref: { path: string }) => ops.push(() => deleteDoc(ref.path)),
        commit: async () => ops.forEach((op) => op()),
      };
    },
    runTransaction: async (
      fn: (tx: {
        get: (ref: { path: string }) => Promise<{
          exists: boolean;
          id: string;
          data: () => DocData | undefined;
        }>;
        set: (
          ref: { path: string },
          data: DocData,
          options?: { merge?: boolean },
        ) => void;
        update: (ref: { path: string }, patch: DocData) => void;
        delete: (ref: { path: string }) => void;
      }) => Promise<unknown>,
    ) => {
      const ops: Array<() => void> = [];
      const tx = {
        get: async (ref: { path: string }) => {
          const { colPath, id } = splitDoc(ref.path);
          const data = colMap(colPath).get(id);
          return { exists: data !== undefined, id, data: () => data };
        },
        set: (
          ref: { path: string },
          data: DocData,
          options?: { merge?: boolean },
        ) => ops.push(() => writeDoc(ref.path, data, options?.merge)),
        update: (ref: { path: string }, patch: DocData) =>
          ops.push(() => writeDoc(ref.path, patch, true)),
        delete: (ref: { path: string }) => ops.push(() => deleteDoc(ref.path)),
      };
      const result = await fn(tx);
      ops.forEach((op) => op());
      return result;
    },
  };
  return {
    db,
    clear: () => store.clear(),
    seed: (colPath: string, id: string, data: DocData) => {
      colMap(colPath).set(id, { ...data });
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
  translateText: async () => ({}),
  translateToLocale: async () => null,
  translateIntoLocales: async () => ({}),
  translateIntoLocale: async () => null,
}));

import {
  blockMemberFriend,
  connectMemberFriendByQr,
  deleteMemberFriendship,
  ensureMemberFriendSettings,
  findMemberIdByFriendCode,
  getMemberFriendBlock,
  getMemberFriendSettings,
  getMemberFriendStates,
  getMemberFriendship,
  isMemberPairBlocked,
  listBlockedOtherMemberIds,
  listMemberFriendBlocks,
  listMemberFriendships,
  requestMemberFriend,
  respondMemberFriendRequest,
  setMemberFriendAcceptRequests,
  unblockMemberFriend,
} from './member-friend-store';
import {
  getMemberChatThread,
  listMemberChatThreadsForMember,
} from './member-chat-store';
import { memberPairThreadId } from './member-chat';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const snapshot = {
  names: { [A]: 'Aさん', [B]: 'Bさん' },
  iconUrls: {},
};

beforeEach(() => {
  fake.clear();
  fake.seed('portalMembers', A, { eventIds: ['event-1'] });
  fake.seed('portalMembers', B, { eventIds: ['event-1'] });
});

describe('友達申請の受付設定と QR コード', () => {
  it('既定はオフで、QR コードは一度発行したら変わらない', async () => {
    await expect(getMemberFriendSettings(A)).resolves.toMatchObject({
      acceptRequests: false,
      friendCode: '',
    });
    const first = await ensureMemberFriendSettings(A);
    expect(first.acceptRequests).toBe(false);
    expect(first.friendCode.length).toBeGreaterThanOrEqual(24);
    const second = await ensureMemberFriendSettings(A);
    expect(second.friendCode).toBe(first.friendCode);
    await expect(findMemberIdByFriendCode(first.friendCode)).resolves.toBe(A);
    await expect(findMemberIdByFriendCode('x'.repeat(32))).resolves.toBeNull();
  });

  it('オンオフを保存しても QR コードは維持される', async () => {
    const issued = await ensureMemberFriendSettings(A);
    const on = await setMemberFriendAcceptRequests(A, true);
    expect(on).toMatchObject({
      acceptRequests: true,
      friendCode: issued.friendCode,
    });
  });
});

describe('QR 即接続', () => {
  it('申請受付がオフでも即つながり、1対1スレッドが用意される', async () => {
    const result = await connectMemberFriendByQr({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    expect(result.ok && result.friendship).toMatchObject({
      status: 'accepted',
      source: 'qr',
    });
    const thread = await getMemberChatThread(memberPairThreadId(A, B));
    expect(thread?.memberIds).toEqual([A, B]);
    await expect(listMemberFriendships(B)).resolves.toHaveLength(1);
  });
});

describe('友達申請', () => {
  it('相手の受付がオフなら送れない', async () => {
    await expect(
      requestMemberFriend({ myMemberId: A, otherMemberId: B, snapshot }),
    ).resolves.toEqual({ ok: false, reason: 'requests-off' });
    expect(fake.count('memberFriendships')).toBe(0);
  });

  it('申請→承諾でつながり、スレッドが用意される', async () => {
    await setMemberFriendAcceptRequests(B, true);
    const requested = await requestMemberFriend({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    expect(requested).toMatchObject({ ok: true, accepted: false });
    expect(requested.ok && requested.friendship.status).toBe('pending');

    // 申請した本人は自分の申請を承諾できない（自分宛てだけ）
    await expect(
      respondMemberFriendRequest({
        myMemberId: A,
        otherMemberId: B,
        accept: true,
        snapshot,
      }),
    ).resolves.toEqual({ ok: false, reason: 'not-found' });

    const accepted = await respondMemberFriendRequest({
      myMemberId: B,
      otherMemberId: A,
      accept: true,
      snapshot,
    });
    expect(accepted.ok && accepted.friendship?.status).toBe('accepted');
    await expect(
      getMemberChatThread(memberPairThreadId(A, B)),
    ).resolves.not.toBeNull();
  });

  it('辞退すると申請が消える', async () => {
    await setMemberFriendAcceptRequests(B, true);
    await requestMemberFriend({ myMemberId: A, otherMemberId: B, snapshot });
    await expect(
      respondMemberFriendRequest({
        myMemberId: B,
        otherMemberId: A,
        accept: false,
        snapshot,
      }),
    ).resolves.toEqual({ ok: true, friendship: null, block: null });
    await expect(getMemberFriendship(A, B)).resolves.toBeNull();
    await expect(getMemberFriendBlock(A, B)).resolves.toBeNull();
  });

  it('相手から申請が来ていたら、こちらからの申請でその場でつながる', async () => {
    await setMemberFriendAcceptRequests(A, true);
    await requestMemberFriend({ myMemberId: B, otherMemberId: A, snapshot });
    const result = await requestMemberFriend({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    expect(result).toMatchObject({ ok: true, accepted: true });
  });
});

describe('友達削除', () => {
  it('両者から消え、会話は隠れる。再接続で会話が戻る', async () => {
    await connectMemberFriendByQr({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    await expect(deleteMemberFriendship(A, B)).resolves.toBe(true);
    await expect(listMemberFriendships(A)).resolves.toEqual([]);
    await expect(listMemberFriendships(B)).resolves.toEqual([]);
    await expect(listMemberChatThreadsForMember(A)).resolves.toEqual([]);
    await expect(listMemberChatThreadsForMember(B)).resolves.toEqual([]);
    // 履歴自体は消えていない
    const hidden = await getMemberChatThread(memberPairThreadId(A, B));
    expect(hidden?.hiddenForMemberIds).toEqual([A, B]);

    await connectMemberFriendByQr({
      myMemberId: B,
      otherMemberId: A,
      snapshot,
    });
    await expect(listMemberChatThreadsForMember(A)).resolves.toHaveLength(1);
    await expect(listMemberChatThreadsForMember(B)).resolves.toHaveLength(1);
  });

  it('第三者は他人の友達関係を消せない', async () => {
    await connectMemberFriendByQr({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    await expect(deleteMemberFriendship(C, A)).resolves.toBe(false);
    await expect(listMemberFriendships(A)).resolves.toHaveLength(1);
    await expect(listMemberFriendships(C)).resolves.toEqual([]);
  });
});

describe('ブロック', () => {
  it('辞退と同時にブロックすると申請が消え、両者から互いに隠れる', async () => {
    await setMemberFriendAcceptRequests(B, true);
    await requestMemberFriend({ myMemberId: A, otherMemberId: B, snapshot });
    const result = await respondMemberFriendRequest({
      myMemberId: B,
      otherMemberId: A,
      accept: false,
      block: true,
      snapshot,
    });
    expect(result.ok && result.friendship).toBeNull();
    expect(result.ok && result.block).toMatchObject({
      memberIds: [A, B],
      blockedBy: [B],
    });
    await expect(getMemberFriendship(A, B)).resolves.toBeNull();
    // どちらから見てもブロック関係（共有画面で隠す判定）
    await expect(listBlockedOtherMemberIds(A)).resolves.toEqual(new Set([B]));
    await expect(listBlockedOtherMemberIds(B)).resolves.toEqual(new Set([A]));
    await expect(isMemberPairBlocked(A, B)).resolves.toBe(true);
    // 関係状態も出ない
    await expect(getMemberFriendStates(A, [B])).resolves.toEqual(new Map());
    // ブロック一覧に出るのはブロックした本人側だけ
    await expect(listMemberFriendBlocks(B)).resolves.toHaveLength(1);
  });

  it('ブロック中は申請も QR 接続もできない', async () => {
    await setMemberFriendAcceptRequests(B, true);
    await blockMemberFriend({ myMemberId: B, otherMemberId: A, snapshot });
    await expect(
      requestMemberFriend({ myMemberId: A, otherMemberId: B, snapshot }),
    ).resolves.toEqual({ ok: false, reason: 'blocked' });
    await expect(
      connectMemberFriendByQr({ myMemberId: A, otherMemberId: B, snapshot }),
    ).resolves.toEqual({ ok: false, reason: 'blocked' });
    await expect(
      connectMemberFriendByQr({ myMemberId: B, otherMemberId: A, snapshot }),
    ).resolves.toEqual({ ok: false, reason: 'blocked' });
    expect(fake.count('memberFriendships')).toBe(0);
  });

  it('解除するとブロックが消え、再び申請できる', async () => {
    await setMemberFriendAcceptRequests(B, true);
    await blockMemberFriend({ myMemberId: B, otherMemberId: A, snapshot });
    // ブロックしていない側は解除できない
    await expect(unblockMemberFriend(A, B)).resolves.toBe(false);
    await expect(unblockMemberFriend(B, A)).resolves.toBe(true);
    await expect(getMemberFriendBlock(A, B)).resolves.toBeNull();
    await expect(listBlockedOtherMemberIds(A)).resolves.toEqual(new Set());
    await expect(
      requestMemberFriend({ myMemberId: A, otherMemberId: B, snapshot }),
    ).resolves.toMatchObject({ ok: true, accepted: false });
  });

  it('友達をブロックすると関係と会話が両者から隠れる', async () => {
    await connectMemberFriendByQr({
      myMemberId: A,
      otherMemberId: B,
      snapshot,
    });
    await blockMemberFriend({ myMemberId: A, otherMemberId: B, snapshot });
    await expect(listMemberFriendships(A)).resolves.toEqual([]);
    await expect(listMemberFriendships(B)).resolves.toEqual([]);
    await expect(listMemberChatThreadsForMember(A)).resolves.toEqual([]);
    await expect(listMemberChatThreadsForMember(B)).resolves.toEqual([]);
    // 履歴自体は残っている
    const hidden = await getMemberChatThread(memberPairThreadId(A, B));
    expect(hidden?.hiddenForMemberIds).toEqual([A, B]);
  });

  it('両者がブロックしていたら、片方の解除ではまだ隠れたまま', async () => {
    await blockMemberFriend({ myMemberId: A, otherMemberId: B, snapshot });
    await blockMemberFriend({ myMemberId: B, otherMemberId: A, snapshot });
    await expect(unblockMemberFriend(A, B)).resolves.toBe(true);
    await expect(isMemberPairBlocked(A, B)).resolves.toBe(true);
    await expect(unblockMemberFriend(B, A)).resolves.toBe(true);
    await expect(isMemberPairBlocked(A, B)).resolves.toBe(false);
  });
});
