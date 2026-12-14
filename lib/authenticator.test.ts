// lib/authenticator.test.ts
// Authenticator 連携の検証規則（試行制限・リプレイ防止）と、引き継ぎの
// 付け替え（移動・マージ規則）をフェイク Firestore で検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  store: new Map<string, Record<string, any>>(),
  verifyIdToken: vi.fn(),
  unsubscribeFromTopic: vi.fn(async () => {}),
  removeUnifiedPortalTile: vi.fn(async () => true),
  carryOverGacha: vi.fn(async () => ({ surviving: null, survivingCouponId: null })),
  getEvent: vi.fn(async () => ({
    stampGoalCount: 3,
    stampRewardType: 'benefit',
    stampBenefitText: '特典テスト',
    stampRewardUseFrom: null,
    stampRewardUseUntil: null,
    stampMilestones: [
      {
        count: 2,
        rewardType: 'benefit',
        benefitText: '途中特典テスト',
        useFrom: null,
        useUntil: null,
      },
    ],
  })),
  autoId: 0,
}));

// ─── フェイク Firestore ───
// パス（collection/doc/...）をキーにした Map で、authenticator.ts と
// portal.ts が使う API 表面（doc/collection/where/limit/batch/
// runTransaction）だけを再現する。
function createFakeFirestore(store: Map<string, Record<string, any>>) {
  const isSentinel = (v: unknown, key: string) =>
    typeof v === 'object' && v !== null && key in (v as Record<string, unknown>);

  function resolveData(
    data: Record<string, unknown>,
    existing: Record<string, any> | undefined,
    merge: boolean,
  ): Record<string, any> {
    const next: Record<string, any> = merge && existing ? { ...existing } : {};
    for (const [field, value] of Object.entries(data)) {
      if (isSentinel(value, '__serverTimestamp')) {
        next[field] = new Date();
      } else if (isSentinel(value, '__arrayUnion')) {
        const cur = Array.isArray(next[field]) ? next[field] : [];
        const add = (value as { __arrayUnion: unknown[] }).__arrayUnion;
        next[field] = [...new Set([...cur, ...add])];
      } else if (isSentinel(value, '__arrayRemove')) {
        const cur = Array.isArray(next[field]) ? next[field] : [];
        const remove = (value as { __arrayRemove: unknown[] }).__arrayRemove;
        next[field] = cur.filter((v: unknown) => !remove.includes(v));
      } else if (isSentinel(value, '__fieldDelete')) {
        delete next[field];
      } else {
        next[field] = value;
      }
    }
    return next;
  }

  function applySet(path: string, data: Record<string, unknown>, merge: boolean) {
    store.set(path, resolveData(data, store.get(path), merge));
  }

  function snapshot(path: string) {
    const exists = store.has(path);
    return {
      exists,
      id: path.split('/').pop() ?? path,
      ref: docRef(path),
      data: () => store.get(path),
    };
  }

  function docRef(path: string): any {
    return {
      _path: path,
      id: path.split('/').pop() ?? path,
      get: async () => snapshot(path),
      set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) =>
        applySet(path, data, !!opts?.merge),
      update: async (data: Record<string, unknown>) => applySet(path, data, true),
      delete: async () => {
        store.delete(path);
      },
      collection: (name: string) => collectionRef(`${path}/${name}`),
    };
  }

  function queryDocs(
    path: string,
    filters: Array<{ field: string; op: string; value: unknown }>,
    limitN: number | null,
  ) {
    const prefix = `${path}/`;
    const docs: any[] = [];
    for (const [p, data] of store.entries()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      if (rest.includes('/')) continue;
      const matches = filters.every(({ field, op, value }) =>
        op === 'array-contains'
          ? Array.isArray(data[field]) && data[field].includes(value)
          : data[field] === value,
      );
      if (matches) {
        docs.push({ id: rest, ref: docRef(p), data: () => data });
      }
    }
    const limited = limitN ? docs.slice(0, limitN) : docs;
    return { docs: limited, empty: limited.length === 0 };
  }

  function makeQuery(
    path: string,
    filters: Array<{ field: string; op: string; value: unknown }>,
    limitN: number | null,
  ): any {
    return {
      _query: { path, filters, limitN },
      where: (field: string, op: string, value: unknown) =>
        makeQuery(path, [...filters, { field, op, value }], limitN),
      limit: (n: number) => makeQuery(path, filters, n),
      get: async () => queryDocs(path, filters, limitN),
    };
  }

  function collectionRef(path: string): any {
    return {
      _path: path,
      doc: (id?: string) => docRef(`${path}/${id ?? `auto-${++mocks.autoId}`}`),
      where: (field: string, op: string, value: unknown) =>
        makeQuery(path, [{ field, op, value }], null),
      get: async () => queryDocs(path, [], null),
    };
  }

  return {
    collection: (name: string) => collectionRef(name),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: any, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          ops.push(() => applySet(ref._path, data, !!opts?.merge)),
        update: (ref: any, data: Record<string, unknown>) =>
          ops.push(() => applySet(ref._path, data, true)),
        delete: (ref: any) =>
          ops.push(() => {
            store.delete(ref._path);
          }),
        commit: async () => {
          ops.forEach((op) => op());
        },
      };
    },
    runTransaction: async (fn: (tx: any) => Promise<unknown>) =>
      fn({
        get: async (ref: any) =>
          ref._query
            ? queryDocs(ref._query.path, ref._query.filters, ref._query.limitN)
            : snapshot(ref._path),
        set: (ref: any, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          applySet(ref._path, data, !!opts?.merge),
        update: (ref: any, data: Record<string, unknown>) =>
          applySet(ref._path, data, true),
        delete: (ref: any) => {
          store.delete(ref._path);
        },
      }),
  };
}

vi.mock('./firebase-admin', () => ({
  db: createFakeFirestore(mocks.store),
  authAdmin: { verifyIdToken: mocks.verifyIdToken },
  messaging: { unsubscribeFromTopic: mocks.unsubscribeFromTopic },
  getAdminAccessToken: async () => '',
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => ({ __serverTimestamp: true }),
    arrayUnion: (...values: unknown[]) => ({ __arrayUnion: values }),
    arrayRemove: (...values: unknown[]) => ({ __arrayRemove: values }),
    delete: () => ({ __fieldDelete: true }),
  },
  Timestamp: {
    fromMillis: (ms: number) => ({
      toMillis: () => ms,
      toDate: () => new Date(ms),
    }),
  },
}));

// 本人キーまわりの純粋関数だけ実物と同じ実装で差し替える
// （各 lib 本体は依存が大きいため読み込まない）。
vi.mock('./event-coupon', async () => {
  const { createHash } = await import('node:crypto');
  return {
    claimIdFor: (memberId: string, couponId: string) => `${memberId}_${couponId}`,
    memberIdForDevice: (deviceUid: string) =>
      createHash('sha256').update(`device:${deviceUid.trim()}`).digest('hex'),
    memberIdForPhone: (phoneE164: string) =>
      createHash('sha256').update(phoneE164.trim()).digest('hex'),
    listClaimsByMember: async () => [],
  };
});
vi.mock('./event-stamp', () => ({
  EVENT_STAMPS_COLLECTION: 'stamps',
  EVENT_FREE_COUPONS_COLLECTION: 'freeCoupons',
  stampIdFor: (memberId: string, round: number, exhibitorId: string) =>
    `${memberId}_${round}_${exhibitorId}`,
  // lib/event-stamp.ts の resolveCurrentRound と同じ判定
  resolveCurrentRound: (
    storedRound: unknown,
    stampRounds: number[],
    goalCount: number,
  ) => {
    if (
      typeof storedRound === 'number' &&
      Number.isInteger(storedRound) &&
      storedRound >= 1
    ) {
      return storedRound;
    }
    if (stampRounds.length === 0) return 1;
    const maxRound = Math.max(...stampRounds);
    const countInMax = stampRounds.filter((r) => r === maxRound).length;
    return countInMax >= goalCount ? maxRound + 1 : maxRound;
  },
  buildStampRewardSnapshot: (event: {
    stampRewardType: string;
    stampBenefitText: string;
    stampRewardUseFrom?: string | null;
    stampRewardUseUntil?: string | null;
  }) =>
    event.stampRewardType === 'benefit'
      ? {
          rewardType: 'benefit',
          benefitText: event.stampBenefitText,
          useFrom: event.stampRewardUseFrom ?? null,
          useUntil: event.stampRewardUseUntil ?? null,
        }
      : {
          rewardType: 'free-dish',
          benefitText: '',
          useFrom: event.stampRewardUseFrom ?? null,
          useUntil: event.stampRewardUseUntil ?? null,
        },
}));
vi.mock('./event-review', () => ({
  EVENT_REVIEWS_COLLECTION: 'reviews',
  reviewIdFor: (memberId: string, exhibitorId: string) =>
    `${memberId}_${exhibitorId}`,
}));
vi.mock('./event-login', () => {
  // lib/event-login.ts の parseLoginBonusState / loginBonusStateFields と同じ判定
  const readNonNegativeInt = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0
      ? value
      : 0;
  return {
    parseLoginBonusState: (data: Record<string, any> | undefined | null) => {
      if (!data) {
        return {
          countInCycle: 0,
          lastCheckinDate: null,
          cyclesCompleted: 0,
          totalEarned: 0,
        };
      }
      return {
        countInCycle: readNonNegativeInt(data.loginCountInCycle),
        lastCheckinDate:
          typeof data.loginLastCheckinDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(data.loginLastCheckinDate)
            ? data.loginLastCheckinDate
            : null,
        cyclesCompleted: readNonNegativeInt(data.loginCyclesCompleted),
        totalEarned: readNonNegativeInt(data.loginTotalEarned),
      };
    },
    loginBonusStateFields: (state: {
      countInCycle: number;
      lastCheckinDate: string | null;
      cyclesCompleted: number;
      totalEarned: number;
    }) => ({
      loginCountInCycle: state.countInCycle,
      loginLastCheckinDate: state.lastCheckinDate,
      loginCyclesCompleted: state.cyclesCompleted,
      loginTotalEarned: state.totalEarned,
    }),
  };
});
vi.mock('./event-chat', () => ({
  CHAT_THREADS_COLLECTION: 'chatThreads',
  CHAT_MESSAGES_SUBCOLLECTION: 'messages',
  CHAT_PROFILES_COLLECTION: 'chatProfiles',
}));
vi.mock('./event-gacha', () => ({
  EVENT_GACHA_DRAWS_COLLECTION: 'gachaDraws',
  // 実物の carryOverGacha は lib/event-gacha.test.ts で検証済み。
  // ここでは「呼ばれたこと」と、ガチャ分が無料クーポン統合で
  // 触られないことだけを見るため、呼び出し記録に差し替える。
  carryOverGacha: mocks.carryOverGacha,
}));
vi.mock('./member-friends', () => ({
  MEMBER_FRIENDSHIPS_COLLECTION: 'memberFriendships',
  MEMBER_FRIEND_SETTINGS_COLLECTION: 'memberFriendSettings',
  memberFriendshipId: (a: string, b: string) =>
    a < b ? `${a}__${b}` : `${b}__${a}`,
}));
vi.mock('./member-chat', () => ({
  MEMBER_CHAT_THREADS_COLLECTION: 'memberChatThreads',
  MEMBER_CHAT_MESSAGES_SUBCOLLECTION: 'messages',
  PORTAL_CHAT_THREADS_COLLECTION: 'portalChatThreads',
  memberPairThreadId: (a: string, b: string) =>
    a < b ? `${a}__${b}` : `${b}__${a}`,
  sortedMemberPair: (a: string, b: string) =>
    (a < b ? [a, b] : [b, a]) as [string, string],
}));
vi.mock('./event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('./portal-link', () => ({
  removeUnifiedPortalTile: mocks.removeUnifiedPortalTile,
}));

const {
  AUTHENTICATOR_COLLECTION,
  SUBSCRIBER_CARRY_FIELD,
  confirmLink,
  createPendingLink,
  deleteLinksByUid,
  findActiveLinkByUid,
  findPendingLinkByUid,
  getVerifiedIdentity,
  mergeFriendshipRecords,
  mergeLoginStates,
  mergeMemberThreadRecords,
  readSubscriberProgress,
  resolveMergedMilestones,
  resolveMergedStampRound,
  retargetLink,
  subscriberCarryRestoreFields,
  transferMemberData,
  verifyRecoveryCode,
} = await import('./authenticator');
const { totp } = await import('./totp');
const { memberIdForDevice } = await import('./event-coupon');

const UID_OLD = 'uid-old-device';
const UID_NEW = 'uid-new-device';
const MEMBER_OLD = memberIdForDevice(UID_OLD);
const MEMBER_NEW = memberIdForDevice(UID_NEW);
const MEMBER_OTHER = 'member-other-person';
const EVENT_ID = 'event-1';

function linkPath(recoveryId: string) {
  return `${AUTHENTICATOR_COLLECTION}/${recoveryId}`;
}

function put(path: string, data: Record<string, any>) {
  mocks.store.set(path, data);
}

function get(path: string) {
  return mocks.store.get(path);
}

async function startAndConfirm(uid: string): Promise<{ recoveryId: string; seedBase32: string }> {
  const { recoveryId, seedBase32 } = await createPendingLink(uid);
  const pending = await findPendingLinkByUid(uid);
  expect(pending).not.toBeNull();
  const result = await confirmLink(pending!, totp(seedBase32, Date.now()), {
    memberId: memberIdForDevice(uid),
  });
  expect(result.ok).toBe(true);
  return { recoveryId, seedBase32 };
}

beforeEach(() => {
  mocks.store.clear();
  mocks.verifyIdToken.mockReset();
  mocks.unsubscribeFromTopic.mockClear();
  mocks.removeUnifiedPortalTile.mockClear();
  mocks.carryOverGacha.mockClear();
  mocks.getEvent.mockClear();
});

describe('getVerifiedIdentity', () => {
  it('IDトークンから uid と memberId（uid のハッシュ）を導く', async () => {
    mocks.verifyIdToken.mockResolvedValue({ uid: UID_OLD });
    const identity = await getVerifiedIdentity(
      new Request('http://localhost', {
        headers: { Authorization: 'Bearer ' + 'test-token' },
      }),
    );
    expect(identity).toEqual({ uid: UID_OLD, memberId: MEMBER_OLD });
  });

  it('トークンが無ければ null', async () => {
    expect(await getVerifiedIdentity(new Request('http://localhost'))).toBeNull();
  });
});

describe('連携の開始と確定', () => {
  it('開始で pending が作られ、確定で active + memberId が記録される', async () => {
    const { recoveryId } = await startAndConfirm(UID_OLD);
    const doc = get(linkPath(recoveryId));
    expect(doc?.status).toBe('active');
    expect(doc?.memberId).toBe(MEMBER_OLD);
    expect(doc?.customerUid).toBe(UID_OLD);
    const active = await findActiveLinkByUid(UID_OLD);
    expect(active?.recoveryId).toBe(recoveryId);
  });

  it('開始し直すと pending は作り直される（古い pending は消える）', async () => {
    const first = await createPendingLink(UID_OLD);
    const second = await createPendingLink(UID_OLD);
    expect(mocks.store.has(linkPath(first.recoveryId))).toBe(false);
    expect(mocks.store.has(linkPath(second.recoveryId))).toBe(true);
  });

  it('間違ったコードは invalid で、失敗回数が数えられる', async () => {
    const { seedBase32 } = await createPendingLink(UID_OLD);
    const pending = await findPendingLinkByUid(UID_OLD);
    const result = await confirmLink(pending!, '000000' === totp(seedBase32, Date.now()) ? '111111' : '000000', {
      memberId: MEMBER_OLD,
    });
    expect(result).toEqual({ ok: false, reason: 'invalid' });
    const doc = get(linkPath(pending!.recoveryId));
    expect(doc?.failedAttempts).toBe(1);
    expect(doc?.status).toBe('pending');
  });

  it('5回失敗で30分ロックされ、ロック中は正しいコードでも locked', async () => {
    const { recoveryId, seedBase32 } = await createPendingLink(UID_OLD);
    const pending = await findPendingLinkByUid(UID_OLD);
    const wrong = totp(seedBase32, Date.now()) === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await confirmLink(pending!, wrong, { memberId: MEMBER_OLD });
    }
    const doc = get(linkPath(recoveryId));
    expect(doc?.failedAttempts).toBe(0); // ロック時にカウンタはリセット
    const locked = await confirmLink(pending!, totp(seedBase32, Date.now()), {
      memberId: MEMBER_OLD,
    });
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.reason).toBe('locked');
  });

  it('成功したコードの使い回しは replay として失敗に数える', async () => {
    const { recoveryId, seedBase32 } = await startAndConfirm(UID_OLD);
    const code = totp(seedBase32, Date.now());
    const { result } = await verifyRecoveryCode(recoveryId, code);
    expect(result).toEqual({ ok: false, reason: 'replay' });
  });
});

describe('verifyRecoveryCode / retargetLink / deleteLinksByUid', () => {
  it('pending の連携では復旧できない（not_found に倒す）', async () => {
    const { recoveryId, seedBase32 } = await createPendingLink(UID_OLD);
    const { result, link } = await verifyRecoveryCode(recoveryId, totp(seedBase32, Date.now()));
    expect(result).toEqual({ ok: false, reason: 'not_found' });
    expect(link).toBeNull();
  });

  it('引き継ぎ後は連携の所有者が新端末に移り、解除で消える', async () => {
    const { recoveryId, seedBase32 } = await startAndConfirm(UID_OLD);
    const nextCode = totp(seedBase32, Date.now() + 30_000);
    const { result, link } = await verifyRecoveryCode(recoveryId, nextCode);
    expect(result.ok).toBe(true);
    await retargetLink(link!, { uid: UID_NEW, memberId: MEMBER_NEW });
    const doc = get(linkPath(recoveryId));
    expect(doc?.customerUid).toBe(UID_NEW);
    expect(doc?.memberId).toBe(MEMBER_NEW);
    expect(await deleteLinksByUid(UID_NEW)).toBe(1);
    expect(mocks.store.has(linkPath(recoveryId))).toBe(false);
  });
});

describe('進行状態の純粋関数', () => {
  it('mergeLoginStates は新しいチェックイン日の連続を正とし、累計は最大値を採る', () => {
    const merged = mergeLoginStates(
      { countInCycle: 2, lastCheckinDate: '2026-12-12', cyclesCompleted: 1, totalEarned: 1 },
      { countInCycle: 4, lastCheckinDate: '2026-12-10', cyclesCompleted: 0, totalEarned: 0 },
      [1],
    );
    expect(merged).toEqual({
      countInCycle: 2,
      lastCheckinDate: '2026-12-12',
      cyclesCompleted: 1,
      totalEarned: 1,
    });
  });

  it('resolveMergedStampRound は統合で達成した周を発行対象として返す', () => {
    const { round, issueRounds } = resolveMergedStampRound(
      [1, 1],
      [1, 1, 1],
      3,
      new Set<number>(),
    );
    expect(issueRounds).toEqual([1]);
    expect(round).toBe(2);
    // 発行済みの周は対象にならない
    const done = resolveMergedStampRound([2, null], [1, 1, 1, 2], 3, new Set([1]));
    expect(done.issueRounds).toEqual([]);
    expect(done.round).toBe(2);
  });

  it('resolveMergedMilestones は統合で初めて到達した途中の特典だけを返す', () => {
    // 1周目 3個（特典2個に到達・未発行）、2周目 1個（未到達）
    expect(resolveMergedMilestones([1, 1, 1, 2], [2], new Set())).toEqual([
      { round: 1, count: 2 },
    ]);
    // 発行済み（印あり）は対象にならない
    expect(
      resolveMergedMilestones([1, 1, 1], [2], new Set(['1:2'])),
    ).toEqual([]);
    // 複数の特典・複数周
    expect(
      resolveMergedMilestones([1, 1, 2, 2, 2], [2, 3], new Set(['2:2'])),
    ).toEqual([
      { round: 1, count: 2 },
      { round: 2, count: 3 },
    ]);
  });

  it('subscriberCarryRestoreFields は欠けている項目だけを補う', () => {
    const carry = {
      stampRound: 2,
      loginCountInCycle: 2,
      loginLastCheckinDate: '2026-12-12',
      loginCyclesCompleted: 1,
      loginTotalEarned: 1,
      lastNoticeSeenAt: '2026-12-12T00:00:00.000Z',
    };
    expect(subscriberCarryRestoreFields(carry, null)).toEqual(carry);
    expect(
      subscriberCarryRestoreFields(carry, {
        stampRound: 3,
        lastNoticeSeenAt: '2026-12-13T00:00:00.000Z',
      }),
    ).toEqual({
      loginCountInCycle: 2,
      loginLastCheckinDate: '2026-12-12',
      loginCyclesCompleted: 1,
      loginTotalEarned: 1,
    });
    expect(subscriberCarryRestoreFields(null, null)).toEqual({});
  });

  it('readSubscriberProgress は購読者が無ければ members の預かり分から読む', () => {
    const progress = readSubscriberProgress(null, {
      [SUBSCRIBER_CARRY_FIELD]: { stampRound: 4, loginCountInCycle: 1 },
    });
    expect(progress.stampRound).toBe(4);
    expect(progress.login.countInCycle).toBe(1);
  });
});

describe('ペア文書の純粋関数', () => {
  it('mergeFriendshipRecords は承諾済みを勝たせ、控えのキーを付け替える', () => {
    const merged = mergeFriendshipRecords(
      {
        memberIds: [MEMBER_OLD, MEMBER_OTHER].sort(),
        status: 'pending',
        requestedBy: MEMBER_OLD,
        source: 'request',
        names: { [MEMBER_OLD]: '旧端末の名前', [MEMBER_OTHER]: '相手' },
        iconUrls: { [MEMBER_OLD]: 'https://example.com/old.png' },
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-02T00:00:00Z'),
      },
      {
        memberIds: [MEMBER_NEW, MEMBER_OTHER].sort(),
        status: 'accepted',
        requestedBy: MEMBER_OTHER,
        source: 'qr',
        names: { [MEMBER_NEW]: '新端末の名前' },
        iconUrls: {},
        createdAt: new Date('2026-12-10T00:00:00Z'),
        updatedAt: new Date('2026-12-11T00:00:00Z'),
      },
      MEMBER_OLD,
      MEMBER_NEW,
      MEMBER_OTHER,
    );
    expect(merged.status).toBe('accepted');
    expect(merged.memberIds).toEqual([MEMBER_NEW, MEMBER_OTHER].sort());
    expect((merged.names as Record<string, string>)[MEMBER_NEW]).toBe('新端末の名前');
    expect((merged.names as Record<string, string>)[MEMBER_OTHER]).toBe('相手');
    expect(merged.createdAt).toEqual(new Date('2026-12-01T00:00:00Z'));
  });

  it('mergeMemberThreadRecords は発言を寄せて最終発言と未読を作り直す', () => {
    const { thread, messages } = mergeMemberThreadRecords(
      {
        memberIds: [MEMBER_OLD, MEMBER_OTHER].sort(),
        names: { [MEMBER_OLD]: '旧' },
        sharedEventIds: [EVENT_ID],
        lastMessageText: '旧の最新',
        lastSenderMemberId: MEMBER_OTHER,
        lastMessageAt: new Date('2026-12-10T00:00:00Z'),
        unreadByMember: { [MEMBER_OLD]: 2, [MEMBER_OTHER]: 1 },
        hiddenForMemberIds: [],
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-10T00:00:00Z'),
      },
      [
        {
          id: 'msg-old-1',
          data: {
            senderMemberId: MEMBER_OLD,
            text: '旧から',
            createdAt: new Date('2026-12-09T00:00:00Z'),
          },
        },
        {
          id: 'msg-old-2',
          data: {
            senderMemberId: MEMBER_OTHER,
            text: '旧の最新',
            createdAt: new Date('2026-12-10T00:00:00Z'),
          },
        },
      ],
      {
        memberIds: [MEMBER_NEW, MEMBER_OTHER].sort(),
        names: { [MEMBER_NEW]: '新' },
        sharedEventIds: [],
        lastMessageText: '新の最新',
        lastSenderMemberId: MEMBER_NEW,
        lastMessageAt: new Date('2026-12-12T00:00:00Z'),
        unreadByMember: { [MEMBER_NEW]: 1, [MEMBER_OTHER]: 3 },
        hiddenForMemberIds: [MEMBER_NEW],
        createdAt: new Date('2026-12-11T00:00:00Z'),
        updatedAt: new Date('2026-12-12T00:00:00Z'),
      },
      [
        {
          id: 'msg-new-1',
          data: {
            senderMemberId: MEMBER_NEW,
            text: '新の最新',
            createdAt: new Date('2026-12-12T00:00:00Z'),
          },
        },
      ],
      MEMBER_OLD,
      MEMBER_NEW,
      MEMBER_OTHER,
    );
    expect(messages.map((m) => m.id)).toEqual(['msg-old-1', 'msg-old-2', 'msg-new-1']);
    expect(messages[0].data.senderMemberId).toBe(MEMBER_NEW);
    expect(thread.lastMessageText).toBe('新の最新');
    expect(thread.lastSenderMemberId).toBe(MEMBER_NEW);
    // 自分宛て未読は合算（2+1）、相手宛ては大きい方（3）
    expect(thread.unreadByMember).toEqual({ [MEMBER_NEW]: 3, [MEMBER_OTHER]: 3 });
    expect(thread.hiddenForMemberIds).toEqual([MEMBER_NEW]);
    expect(thread.createdAt).toEqual(new Date('2026-12-01T00:00:00Z'));
  });
});

describe('transferMemberData（基本の移動）', () => {
  it('本人データを新 memberId へ移動し、旧側を消す。購読は移動せず進行状態を預ける', async () => {
    put(`events/${EVENT_ID}`, { name: 'テストラリー' });
    put(`events/${EVENT_ID}/members/${MEMBER_OLD}`, {
      authMethod: 'device',
      deviceUid: UID_OLD,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/subscribers/${MEMBER_OLD}`, {
      memberId: MEMBER_OLD,
      fcmToken: 'old-token',
      lang: 'ja',
      stampRound: 2,
      loginCountInCycle: 2,
      loginLastCheckinDate: '2026-12-12',
      loginCyclesCompleted: 1,
      loginTotalEarned: 1,
      lastNoticeSeenAt: '2026-12-12T01:00:00.000Z',
      admissionQrContent: 'ADMISSION-QR',
    });
    // スタンプ: 1周目達成済み（3店）、2周目 2/3
    for (const shop of ['shop-a', 'shop-b', 'shop-c']) {
      put(`events/${EVENT_ID}/stamps/${MEMBER_OLD}_1_${shop}`, {
        memberId: MEMBER_OLD,
        exhibitorId: shop,
        exhibitorName: shop,
        round: 1,
        grantedAt: new Date('2026-12-05T00:00:00Z'),
        grantedDateJst: '2026-12-05',
      });
    }
    for (const shop of ['shop-a', 'shop-b']) {
      put(`events/${EVENT_ID}/stamps/${MEMBER_OLD}_2_${shop}`, {
        memberId: MEMBER_OLD,
        exhibitorId: shop,
        exhibitorName: shop,
        round: 2,
        grantedAt: new Date('2026-12-10T00:00:00Z'),
        grantedDateJst: '2026-12-10',
      });
    }
    put(`events/${EVENT_ID}/freeCoupons/free-1`, {
      memberId: MEMBER_OLD,
      kind: 'stamp',
      round: 1,
      rewardType: 'benefit',
      benefitText: '特典テスト',
      status: 'active',
      issuedAt: new Date('2026-12-05T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/freeCoupons/free-milestone-1`, {
      memberId: MEMBER_OLD,
      kind: 'stamp',
      round: 1,
      milestoneCount: 2,
      rewardType: 'benefit',
      benefitText: '途中特典テスト',
      status: 'active',
      issuedAt: new Date('2026-12-05T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/freeCoupons/free-2`, {
      memberId: MEMBER_OLD,
      kind: 'login',
      round: 1,
      status: 'used',
      usedExhibitorId: 'shop-a',
      issuedAt: new Date('2026-12-08T00:00:00Z'),
    });
    // ガチャ当選クーポン（移動は carryOverGacha 側。ここでは触らない）
    put(`events/${EVENT_ID}/freeCoupons/free-gacha-1`, {
      memberId: MEMBER_OLD,
      kind: 'gacha',
      round: 1,
      gachaRank: 1,
      prizeName: '1等',
      status: 'active',
      issuedAt: new Date('2026-12-09T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/gachaDraws/${MEMBER_OLD}`, {
      memberId: MEMBER_OLD,
      rank: 1,
      prizeName: '1等',
      freeCouponId: 'free-gacha-1',
      drawnAt: new Date('2026-12-09T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/claims/${MEMBER_OLD}_coupon-1`, {
      memberId: MEMBER_OLD,
      couponId: 'coupon-1',
      exhibitorId: 'shop-a',
      status: 'claimed',
      claimedAt: new Date('2026-12-06T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/claims/${MEMBER_OLD}_coupon-2`, {
      memberId: MEMBER_OLD,
      couponId: 'coupon-2',
      exhibitorId: 'shop-b',
      status: 'redeemed',
      claimedAt: new Date('2026-12-06T00:00:00Z'),
      redeemedAt: new Date('2026-12-07T00:00:00Z'),
      redeemedBy: 'shop-b',
    });
    put(`events/${EVENT_ID}/redemptions/${MEMBER_OLD}_coupon-2`, {
      claimId: `${MEMBER_OLD}_coupon-2`,
      couponId: 'coupon-2',
      exhibitorId: 'shop-b',
      memberId: MEMBER_OLD,
      redeemedBy: 'shop-b',
    });
    put(`events/${EVENT_ID}/reviews/${MEMBER_OLD}_shop-a`, {
      memberId: MEMBER_OLD,
      exhibitorId: 'shop-a',
      exhibitorName: 'shop-a',
      stars: 5,
      text: '良い店',
      visible: true,
      createdAt: new Date('2026-12-06T00:00:00Z'),
      updatedAt: new Date('2026-12-06T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/chatProfiles/${MEMBER_OLD}`, {
      iconUrl: 'https://example.com/icon.png',
      updatedAt: new Date('2026-12-06T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/chatThreads/thread-1`, {
      pairType: 'member-organizer',
      memberId: MEMBER_OLD,
      memberName: 'テスト太郎',
      exhibitorId: null,
      status: 'open',
      lastMessageText: '質問です',
      lastSender: 'member',
      lastMessageAt: new Date('2026-12-10T00:00:00Z'),
      unreadForMember: 1,
      unreadForOrganizer: 0,
      unreadForExhibitor: 0,
      createdAt: new Date('2026-12-09T00:00:00Z'),
      updatedAt: new Date('2026-12-10T00:00:00Z'),
    });
    put(`portalMembers/${MEMBER_OLD}`, { eventIds: [EVENT_ID] });
    put(`portalProfiles/${MEMBER_OLD}`, {
      name: 'テスト太郎',
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    });
    put(`portalChatThreads/thread-archived`, {
      memberId: MEMBER_OLD,
      memberName: 'テスト太郎',
      eventId: 'event-old',
      unreadForMember: 0,
    });

    const { transferredEventIds } = await transferMemberData(
      { uid: UID_OLD, memberId: MEMBER_OLD },
      { uid: UID_NEW, memberId: MEMBER_NEW },
    );
    expect(transferredEventIds).toEqual([EVENT_ID]);

    // members が移動し、進行状態が subscriberCarry に預けられている
    const member = get(`events/${EVENT_ID}/members/${MEMBER_NEW}`);
    expect(member?.deviceUid).toBe(UID_NEW);
    expect(member?.[SUBSCRIBER_CARRY_FIELD]).toEqual({
      stampRound: 2,
      loginCountInCycle: 2,
      loginLastCheckinDate: '2026-12-12',
      loginCyclesCompleted: 1,
      loginTotalEarned: 1,
      lastNoticeSeenAt: '2026-12-12T01:00:00.000Z',
    });
    expect(mocks.store.has(`events/${EVENT_ID}/members/${MEMBER_OLD}`)).toBe(false);

    // 購読は移動しない（旧購読は削除、新購読は作られない。入場QRも消える）
    expect(mocks.store.has(`events/${EVENT_ID}/subscribers/${MEMBER_OLD}`)).toBe(false);
    expect(mocks.store.has(`events/${EVENT_ID}/subscribers/${MEMBER_NEW}`)).toBe(false);
    // 旧トークンは全言語トピックから解除される
    expect(mocks.unsubscribeFromTopic).toHaveBeenCalledTimes(4);
    expect(mocks.unsubscribeFromTopic).toHaveBeenCalledWith(
      ['old-token'],
      `event_${EVENT_ID}_users_ja`,
    );

    // スタンプ・無料クーポン・クーポン記録・レビュー・チャットが移動する
    expect(get(`events/${EVENT_ID}/stamps/${MEMBER_NEW}_2_shop-a`)?.memberId).toBe(MEMBER_NEW);
    expect(mocks.store.has(`events/${EVENT_ID}/stamps/${MEMBER_OLD}_2_shop-a`)).toBe(false);
    expect(get(`events/${EVENT_ID}/freeCoupons/free-1`)?.memberId).toBe(MEMBER_NEW);
    expect(get(`events/${EVENT_ID}/freeCoupons/free-milestone-1`)?.memberId).toBe(MEMBER_NEW);
    expect(get(`events/${EVENT_ID}/freeCoupons/free-2`)?.status).toBe('used');
    expect(get(`events/${EVENT_ID}/claims/${MEMBER_NEW}_coupon-1`)?.status).toBe('claimed');
    expect(get(`events/${EVENT_ID}/claims/${MEMBER_NEW}_coupon-2`)?.status).toBe('redeemed');
    expect(get(`events/${EVENT_ID}/redemptions/${MEMBER_NEW}_coupon-2`)?.memberId).toBe(MEMBER_NEW);
    expect(mocks.store.has(`events/${EVENT_ID}/claims/${MEMBER_OLD}_coupon-1`)).toBe(false);
    expect(get(`events/${EVENT_ID}/reviews/${MEMBER_NEW}_shop-a`)?.text).toBe('良い店');
    expect(mocks.store.has(`events/${EVENT_ID}/reviews/${MEMBER_OLD}_shop-a`)).toBe(false);
    expect(get(`events/${EVENT_ID}/chatProfiles/${MEMBER_NEW}`)?.iconUrl).toBe(
      'https://example.com/icon.png',
    );
    expect(mocks.store.has(`events/${EVENT_ID}/chatProfiles/${MEMBER_OLD}`)).toBe(false);
    // 問い合わせスレッドは memberId が付け替えられて残る
    expect(get(`events/${EVENT_ID}/chatThreads/thread-1`)?.memberId).toBe(MEMBER_NEW);

    // ガチャは carryOverGacha が呼ばれ、当選クーポンは無料クーポン統合で
    // 消されたり付け替えられたりしない（モックのため旧のまま残る）
    expect(mocks.carryOverGacha).toHaveBeenCalledWith(expect.anything(), {
      eventId: EVENT_ID,
      oldMemberId: MEMBER_OLD,
      newMemberId: MEMBER_NEW,
    });
    expect(get(`events/${EVENT_ID}/freeCoupons/free-gacha-1`)?.memberId).toBe(MEMBER_OLD);

    // ポータル: 参加先とプロフィールが移動し、共通ポータルの旧タイル削除が送られる
    expect(get(`portalMembers/${MEMBER_NEW}`)?.eventIds).toEqual([EVENT_ID]);
    expect(mocks.store.has(`portalMembers/${MEMBER_OLD}`)).toBe(false);
    expect(get(`portalProfiles/${MEMBER_NEW}`)?.name).toBe('テスト太郎');
    expect(mocks.removeUnifiedPortalTile).toHaveBeenCalledWith(MEMBER_OLD, EVENT_ID);
    // 保持控えのスレッドも付け替えられる
    expect(get(`portalChatThreads/thread-archived`)?.memberId).toBe(MEMBER_NEW);

    // 旧端末の無効化: 旧 memberId の本人ドキュメントはどこにも残らない
    const leftovers = [...mocks.store.entries()].filter(
      ([path, data]) =>
        !path.includes('free-gacha-1') &&
        !path.includes('gachaDraws') &&
        (path.includes(MEMBER_OLD) || data.memberId === MEMBER_OLD),
    );
    expect(leftovers).toEqual([]);
  });

  it('同一 memberId では何もしない', async () => {
    const result = await transferMemberData(
      { uid: UID_OLD, memberId: MEMBER_OLD },
      { uid: UID_OLD, memberId: MEMBER_OLD },
    );
    expect(result.transferredEventIds).toEqual([]);
  });
});

describe('transferMemberData（新端末が既に登録済みの場合のマージ）', () => {
  it('消込済み・非表示が勝ち、統合で達成・特典到達した分の無料クーポンが発行される', async () => {
    put(`events/${EVENT_ID}`, { name: 'テストラリー' });
    put(`events/${EVENT_ID}/members/${MEMBER_OLD}`, {
      authMethod: 'device',
      deviceUid: UID_OLD,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/members/${MEMBER_NEW}`, {
      authMethod: 'device',
      deviceUid: UID_NEW,
      createdAt: new Date('2026-12-11T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/subscribers/${MEMBER_OLD}`, {
      memberId: MEMBER_OLD,
      fcmToken: 'old-token',
      stampRound: 1,
      loginCountInCycle: 2,
      loginLastCheckinDate: '2026-12-12',
      loginCyclesCompleted: 1,
      loginTotalEarned: 1,
    });
    put(`events/${EVENT_ID}/subscribers/${MEMBER_NEW}`, {
      memberId: MEMBER_NEW,
      fcmToken: 'new-token',
      stampRound: 1,
      loginCountInCycle: 1,
      loginLastCheckinDate: '2026-12-10',
      loginCyclesCompleted: 0,
      loginTotalEarned: 0,
    });
    // 旧: 1周目 A,B / 新: 1周目 C → 統合で達成（目標3）＋途中特典（2個）到達
    for (const shop of ['shop-a', 'shop-b']) {
      put(`events/${EVENT_ID}/stamps/${MEMBER_OLD}_1_${shop}`, {
        memberId: MEMBER_OLD,
        exhibitorId: shop,
        round: 1,
        grantedAt: new Date('2026-12-05T00:00:00Z'),
      });
    }
    put(`events/${EVENT_ID}/stamps/${MEMBER_NEW}_1_shop-c`, {
      memberId: MEMBER_NEW,
      exhibitorId: 'shop-c',
      round: 1,
      grantedAt: new Date('2026-12-11T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/freeCoupons/free-login-old`, {
      memberId: MEMBER_OLD,
      kind: 'login',
      round: 1,
      status: 'active',
      issuedAt: new Date('2026-12-08T00:00:00Z'),
    });
    // 同じクーポン: 旧が消込済み、新は未消込 → 消込済みが勝つ
    put(`events/${EVENT_ID}/claims/${MEMBER_OLD}_coupon-1`, {
      memberId: MEMBER_OLD,
      couponId: 'coupon-1',
      status: 'redeemed',
      claimedAt: new Date('2026-12-06T00:00:00Z'),
      redeemedAt: new Date('2026-12-07T00:00:00Z'),
      redeemedBy: 'shop-a',
    });
    put(`events/${EVENT_ID}/claims/${MEMBER_NEW}_coupon-1`, {
      memberId: MEMBER_NEW,
      couponId: 'coupon-1',
      status: 'claimed',
      claimedAt: new Date('2026-12-11T00:00:00Z'),
    });
    // 同じ店のレビュー: 新の方が更新が新しいが、旧が非表示 → 非表示が勝つ
    put(`events/${EVENT_ID}/reviews/${MEMBER_OLD}_shop-a`, {
      memberId: MEMBER_OLD,
      exhibitorId: 'shop-a',
      text: '旧レビュー',
      visible: false,
      createdAt: new Date('2026-12-06T00:00:00Z'),
      updatedAt: new Date('2026-12-06T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/reviews/${MEMBER_NEW}_shop-a`, {
      memberId: MEMBER_NEW,
      exhibitorId: 'shop-a',
      text: '新レビュー',
      visible: true,
      createdAt: new Date('2026-12-11T00:00:00Z'),
      updatedAt: new Date('2026-12-11T00:00:00Z'),
    });
    // 同じ相手の問い合わせスレッドが両端末にある → 発言を寄せて1本化
    put(`events/${EVENT_ID}/chatThreads/thread-old`, {
      pairType: 'member-organizer',
      memberId: MEMBER_OLD,
      memberName: 'テスト太郎',
      exhibitorId: null,
      status: 'open',
      lastMessageText: '旧の質問',
      lastSender: 'member',
      lastMessageAt: new Date('2026-12-09T00:00:00Z'),
      unreadForMember: 1,
      unreadForOrganizer: 0,
      unreadForExhibitor: 0,
      createdAt: new Date('2026-12-09T00:00:00Z'),
      updatedAt: new Date('2026-12-09T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/chatThreads/thread-old/messages/msg-1`, {
      sender: 'member',
      text: '旧の質問',
      createdAt: new Date('2026-12-09T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/chatThreads/thread-new`, {
      pairType: 'member-organizer',
      memberId: MEMBER_NEW,
      memberName: 'テスト太郎',
      exhibitorId: null,
      status: 'open',
      lastMessageText: '新の質問',
      lastSender: 'member',
      lastMessageAt: new Date('2026-12-11T00:00:00Z'),
      unreadForMember: 0,
      unreadForOrganizer: 1,
      unreadForExhibitor: 0,
      createdAt: new Date('2026-12-11T00:00:00Z'),
      updatedAt: new Date('2026-12-11T00:00:00Z'),
    });
    put(`events/${EVENT_ID}/chatThreads/thread-new/messages/msg-2`, {
      sender: 'member',
      text: '新の質問',
      createdAt: new Date('2026-12-11T00:00:00Z'),
    });
    put(`portalMembers/${MEMBER_OLD}`, { eventIds: [EVENT_ID] });

    await transferMemberData(
      { uid: UID_OLD, memberId: MEMBER_OLD },
      { uid: UID_NEW, memberId: MEMBER_NEW },
    );

    // 進行状態は新購読者へ直接書かれ、周は2に進む
    const sub = get(`events/${EVENT_ID}/subscribers/${MEMBER_NEW}`);
    expect(sub?.fcmToken).toBe('new-token');
    expect(sub?.stampRound).toBe(2);
    expect(sub?.loginCountInCycle).toBe(2);
    expect(sub?.loginLastCheckinDate).toBe('2026-12-12');
    expect(sub?.loginCyclesCompleted).toBe(1);
    const member = get(`events/${EVENT_ID}/members/${MEMBER_NEW}`);
    expect(member?.[SUBSCRIBER_CARRY_FIELD]).toBeUndefined();
    expect(member?.createdAt).toEqual(new Date('2026-12-01T00:00:00Z'));

    // 統合で達成した1周目の達成特典と、途中特典（2個）が発行されている
    const issued = [...mocks.store.entries()].filter(
      ([path, data]) =>
        path.startsWith(`events/${EVENT_ID}/freeCoupons/`) &&
        data.kind === 'stamp' &&
        data.round === 1 &&
        data.memberId === MEMBER_NEW,
    );
    expect(issued).toHaveLength(2);
    const completion = issued.find(([, d]) => d.milestoneCount === undefined);
    expect(completion?.[1].rewardType).toBe('benefit');
    expect(completion?.[1].benefitText).toBe('特典テスト');
    const milestone = issued.find(([, d]) => d.milestoneCount === 2);
    expect(milestone?.[1].benefitText).toBe('途中特典テスト');
    expect(get(`events/${EVENT_ID}/freeCoupons/free-login-old`)?.memberId).toBe(MEMBER_NEW);

    // クーポンは消込済みが勝ち、取得日時は古い方が残る
    const claim = get(`events/${EVENT_ID}/claims/${MEMBER_NEW}_coupon-1`);
    expect(claim?.status).toBe('redeemed');
    expect(claim?.claimedAt).toEqual(new Date('2026-12-06T00:00:00Z'));
    expect(claim?.redeemedBy).toBe('shop-a');

    // レビューは新しい本文が残り、非表示は引き継がれる
    const review = get(`events/${EVENT_ID}/reviews/${MEMBER_NEW}_shop-a`);
    expect(review?.text).toBe('新レビュー');
    expect(review?.visible).toBe(false);
    expect(review?.createdAt).toEqual(new Date('2026-12-06T00:00:00Z'));
    expect(mocks.store.has(`events/${EVENT_ID}/reviews/${MEMBER_OLD}_shop-a`)).toBe(false);

    // 問い合わせスレッドは新側へ寄せられ、旧側は消える。未読は合算
    expect(mocks.store.has(`events/${EVENT_ID}/chatThreads/thread-old`)).toBe(false);
    expect(get(`events/${EVENT_ID}/chatThreads/thread-new/messages/msg-1`)?.text).toBe('旧の質問');
    expect(get(`events/${EVENT_ID}/chatThreads/thread-new`)?.unreadForMember).toBe(1);
    expect(get(`events/${EVENT_ID}/chatThreads/thread-new`)?.lastMessageText).toBe('新の質問');
  });

  it('portalMembers に無いラリーも本人データから拾って移動する', async () => {
    put('events/event-2', { name: '台帳だけ残ったラリー' });
    put(`events/event-2/stamps/${MEMBER_OLD}_1_shop-a`, {
      memberId: MEMBER_OLD,
      exhibitorId: 'shop-a',
      round: 1,
      grantedAt: new Date('2026-12-05T00:00:00Z'),
    });

    const { transferredEventIds } = await transferMemberData(
      { uid: UID_OLD, memberId: MEMBER_OLD },
      { uid: UID_NEW, memberId: MEMBER_NEW },
    );
    expect(transferredEventIds).toEqual(['event-2']);
    expect(get(`events/event-2/stamps/${MEMBER_NEW}_1_shop-a`)?.memberId).toBe(MEMBER_NEW);
    // members が無い場合でも進行状態の受け皿が作られる
    const member = get(`events/event-2/members/${MEMBER_NEW}`);
    expect(member?.deviceUid).toBe(UID_NEW);
    expect(member?.[SUBSCRIBER_CARRY_FIELD]?.stampRound).toBe(1);
  });
});

describe('transferMemberData（友達・参加者同士チャット）', () => {
  it('友達設定・友達関係・参加者同士スレッドが新しいペアへ移る', async () => {
    put(`events/${EVENT_ID}`, { name: 'テストラリー' });
    put(`events/${EVENT_ID}/members/${MEMBER_OLD}`, {
      authMethod: 'device',
      deviceUid: UID_OLD,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    });
    put(`portalMembers/${MEMBER_OLD}`, { eventIds: [EVENT_ID] });
    put(`memberFriendSettings/${MEMBER_OLD}`, {
      acceptRequests: true,
      friendCode: 'friend-code-old',
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-05T00:00:00Z'),
    });
    const oldPairId = [MEMBER_OLD, MEMBER_OTHER].sort().join('__');
    const newPairId = [MEMBER_NEW, MEMBER_OTHER].sort().join('__');
    put(`memberFriendships/${oldPairId}`, {
      memberIds: [MEMBER_OLD, MEMBER_OTHER].sort(),
      status: 'accepted',
      requestedBy: MEMBER_OLD,
      source: 'qr',
      names: { [MEMBER_OLD]: 'テスト太郎', [MEMBER_OTHER]: '相手さん' },
      iconUrls: { [MEMBER_OLD]: 'https://example.com/icon.png' },
      createdAt: new Date('2026-12-02T00:00:00Z'),
      updatedAt: new Date('2026-12-02T00:00:00Z'),
      acceptedAt: new Date('2026-12-02T00:00:00Z'),
    });
    put(`memberChatThreads/${oldPairId}`, {
      memberIds: [MEMBER_OLD, MEMBER_OTHER].sort(),
      names: { [MEMBER_OLD]: 'テスト太郎', [MEMBER_OTHER]: '相手さん' },
      sharedEventIds: [EVENT_ID],
      lastMessageText: 'やあ',
      lastSenderMemberId: MEMBER_OLD,
      lastMessageAt: new Date('2026-12-10T00:00:00Z'),
      unreadByMember: { [MEMBER_OTHER]: 1 },
      hiddenForMemberIds: [],
      createdAt: new Date('2026-12-02T00:00:00Z'),
      updatedAt: new Date('2026-12-10T00:00:00Z'),
    });
    put(`memberChatThreads/${oldPairId}/messages/msg-1`, {
      senderMemberId: MEMBER_OLD,
      text: 'やあ',
      imageUrl: null,
      translations: {},
      createdAt: new Date('2026-12-10T00:00:00Z'),
    });

    await transferMemberData(
      { uid: UID_OLD, memberId: MEMBER_OLD },
      { uid: UID_NEW, memberId: MEMBER_NEW },
    );

    // 友達設定が移る（QRコードも維持）
    expect(get(`memberFriendSettings/${MEMBER_NEW}`)?.friendCode).toBe('friend-code-old');
    expect(get(`memberFriendSettings/${MEMBER_NEW}`)?.acceptRequests).toBe(true);
    expect(mocks.store.has(`memberFriendSettings/${MEMBER_OLD}`)).toBe(false);

    // 友達関係は新しいペアIDで残り、旧ペアは消える
    const friendship = get(`memberFriendships/${newPairId}`);
    expect(friendship?.status).toBe('accepted');
    expect(friendship?.requestedBy).toBe(MEMBER_NEW);
    expect(friendship?.names?.[MEMBER_NEW]).toBe('テスト太郎');
    expect(mocks.store.has(`memberFriendships/${oldPairId}`)).toBe(false);

    // 参加者同士スレッドと発言が移り、発言者が付け替えられる
    const thread = get(`memberChatThreads/${newPairId}`);
    expect(thread?.memberIds).toEqual([MEMBER_NEW, MEMBER_OTHER].sort());
    expect(thread?.lastSenderMemberId).toBe(MEMBER_NEW);
    expect(get(`memberChatThreads/${newPairId}/messages/msg-1`)?.senderMemberId).toBe(MEMBER_NEW);
    expect(mocks.store.has(`memberChatThreads/${oldPairId}`)).toBe(false);
    expect(mocks.store.has(`memberChatThreads/${oldPairId}/messages/msg-1`)).toBe(false);
  });
});
