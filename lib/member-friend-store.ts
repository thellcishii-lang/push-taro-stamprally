// lib/member-friend-store.ts
// 参加者同士の友達関係の Firestore 読み書き層（Admin SDK）。
// 関係は memberFriendships/{pairKey} の1ドキュメントで持つため、
// 削除すれば両者から同時に消える。申請受付設定と QR コードは
// memberFriendSettings/{memberId} に置く（既定は申請を受けない）。
import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';
import { getChatProfileIconUrl } from './event-chat-store';
import { getPortalProfile } from './portal';
import {
  MEMBER_CHAT_THREADS_COLLECTION,
  memberPairThreadId,
  type MemberChatThread,
} from './member-chat';
import {
  findOrCreateMemberChatThread,
  findSharedEventIds,
} from './member-chat-store';
import {
  MEMBER_FRIENDSHIPS_COLLECTION,
  MEMBER_FRIEND_SETTINGS_COLLECTION,
  isMemberFriendCode,
  memberFriendState,
  memberFriendshipId,
  parseMemberFriendSettings,
  parseMemberFriendship,
  type MemberFriendSettings,
  type MemberFriendState,
  type MemberFriendship,
} from './member-friends';

export interface MemberFriendSnapshot {
  names: Record<string, string>;
  iconUrls: Record<string, string>;
}

export type RequestFriendResult =
  | { ok: true; friendship: MemberFriendship; accepted: boolean }
  | { ok: false; reason: 'requests-off' | 'self' };

export type RespondFriendRequestResult =
  | { ok: true; friendship: MemberFriendship | null }
  | { ok: false; reason: 'not-found' };

function friendshipsRef() {
  return db.collection(MEMBER_FRIENDSHIPS_COLLECTION);
}

function friendshipRef(memberIdA: string, memberIdB: string) {
  return friendshipsRef().doc(memberFriendshipId(memberIdA, memberIdB));
}

function settingsRef(memberId: string) {
  return db.collection(MEMBER_FRIEND_SETTINGS_COLLECTION).doc(memberId);
}

function mergeSnapshot(
  current: MemberFriendSnapshot,
  next: MemberFriendSnapshot,
): MemberFriendSnapshot {
  return {
    names: { ...current.names, ...next.names },
    iconUrls: { ...current.iconUrls, ...next.iconUrls },
  };
}

function snapshotOf(friendship: MemberFriendship | null): MemberFriendSnapshot {
  return {
    names: friendship?.names ?? {},
    iconUrls: friendship?.iconUrls ?? {},
  };
}

/**
 * 表示名・アイコンの控えを作る。ポータルプロフィールが正で、
 * 無い項目だけ呼び出し側が渡した名前・ラリー内アイコンを使う。
 */
export async function buildMemberFriendSnapshot(input: {
  memberIds: [string, string];
  eventId?: string;
  names?: Record<string, string>;
  iconUrls?: Record<string, string>;
}): Promise<MemberFriendSnapshot> {
  const names: Record<string, string> = {};
  const iconUrls: Record<string, string> = {};
  await Promise.all(
    input.memberIds.map(async (memberId) => {
      const [profile, chatIconUrl] = await Promise.all([
        getPortalProfile(memberId),
        input.eventId
          ? getChatProfileIconUrl(input.eventId, memberId)
          : Promise.resolve(null),
      ]);
      const name = profile?.name || input.names?.[memberId] || '';
      if (name) names[memberId] = name.slice(0, 30);
      const iconUrl =
        profile?.iconUrl || input.iconUrls?.[memberId] || chatIconUrl || '';
      if (iconUrl) iconUrls[memberId] = iconUrl;
    }),
  );
  return { names, iconUrls };
}

/** 設定を読む。未作成なら申請受付オフ・コード未発行として返す。 */
export async function getMemberFriendSettings(
  memberId: string,
): Promise<MemberFriendSettings> {
  const snap = await settingsRef(memberId).get();
  return parseMemberFriendSettings(memberId, snap.data());
}

/** QR 用コードを用意して設定を返す（無ければ推測困難なコードを発行）。 */
export async function ensureMemberFriendSettings(
  memberId: string,
): Promise<MemberFriendSettings> {
  const ref = settingsRef(memberId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = parseMemberFriendSettings(memberId, snap.data());
    if (current.friendCode) return current;
    const friendCode = randomBytes(24).toString('base64url');
    tx.set(
      ref,
      {
        acceptRequests: current.acceptRequests,
        friendCode,
        updatedAt: FieldValue.serverTimestamp(),
        ...(snap.exists
          ? {}
          : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true },
    );
    return { ...current, friendCode };
  });
}

/** 友達申請を受けるかどうかを保存する。QR コードは維持する。 */
export async function setMemberFriendAcceptRequests(
  memberId: string,
  acceptRequests: boolean,
): Promise<MemberFriendSettings> {
  const current = await ensureMemberFriendSettings(memberId);
  await settingsRef(memberId).set(
    {
      acceptRequests,
      friendCode: current.friendCode,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ...current, acceptRequests };
}

/** QR コードから本人を引く。コード自体が接続の合言葉になる。 */
export async function findMemberIdByFriendCode(
  code: unknown,
): Promise<string | null> {
  if (!isMemberFriendCode(code)) return null;
  const snap = await db
    .collection(MEMBER_FRIEND_SETTINGS_COLLECTION)
    .where('friendCode', '==', code)
    .limit(1)
    .get();
  return snap.docs[0]?.id ?? null;
}

export async function getMemberFriendship(
  memberIdA: string,
  memberIdB: string,
): Promise<MemberFriendship | null> {
  const ref = friendshipRef(memberIdA, memberIdB);
  const snap = await ref.get();
  return snap.exists ? parseMemberFriendship(snap.id, snap.data()) : null;
}

/** 自分が当事者の友達関係（申請中を含む）。 */
export async function listMemberFriendships(
  memberId: string,
): Promise<MemberFriendship[]> {
  const snap = await friendshipsRef()
    .where('memberIds', 'array-contains', memberId)
    .limit(300)
    .get();
  return snap.docs
    .map((doc) => parseMemberFriendship(doc.id, doc.data()))
    .filter((f): f is MemberFriendship => f !== null)
    .sort(
      (a, b) =>
        b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
    );
}

/** 複数の相手との関係状態（全体チャットの表示用）。 */
export async function getMemberFriendStates(
  memberId: string,
  otherMemberIds: readonly string[],
): Promise<Map<string, MemberFriendState>> {
  const unique = new Set(
    otherMemberIds.filter((id) => id && id !== memberId),
  );
  const friendships = await listMemberFriendships(memberId);
  const result = new Map<string, MemberFriendState>();
  for (const friendship of friendships) {
    const other =
      friendship.memberIds[0] === memberId
        ? friendship.memberIds[1]
        : friendship.memberIds[0];
    if (unique.has(other)) {
      result.set(other, memberFriendState(friendship, memberId));
    }
  }
  return result;
}

/** 複数人の申請受付設定をまとめて読む（全体チャットの表示用）。 */
export async function getMemberFriendAcceptRequestsMap(
  memberIds: readonly string[],
): Promise<Map<string, boolean>> {
  const unique = [...new Set(memberIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const snaps = await db.getAll(...unique.map((memberId) => settingsRef(memberId)));
  return new Map(
    snaps.map((snap) => [
      snap.id,
      parseMemberFriendSettings(snap.id, snap.data()).acceptRequests,
    ]),
  );
}

/**
 * 承諾済みの友達の1対1スレッドを用意する。友達削除で隠れていた
 * 会話はここで再表示される（履歴は残っている）。
 */
export async function ensureMemberFriendThread(
  friendship: MemberFriendship,
): Promise<MemberChatThread> {
  if (friendship.status !== 'accepted') {
    throw new Error('承諾済みの友達ではありません');
  }
  const [memberIdA, memberIdB] = friendship.memberIds;
  const shared = await findSharedEventIds(memberIdA, memberIdB);
  return findOrCreateMemberChatThread({
    myIdentityKey: memberIdA,
    otherIdentityKey: memberIdB,
    sharedEventIds: shared,
    names: friendship.names,
  });
}

/**
 * QR 読み取りによる即接続。申請受付設定は見ない。
 * 申請中だった関係もその場で承諾済みにする。
 */
export async function connectMemberFriendByQr(input: {
  myMemberId: string;
  otherMemberId: string;
  snapshot: MemberFriendSnapshot;
}): Promise<MemberFriendship> {
  const ref = friendshipRef(input.myMemberId, input.otherMemberId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists
      ? parseMemberFriendship(snap.id, snap.data())
      : null;
    const snapshot = mergeSnapshot(snapshotOf(current), input.snapshot);
    tx.set(
      ref,
      {
        memberIds: [...[input.myMemberId, input.otherMemberId]].sort(),
        status: 'accepted',
        requestedBy: current?.requestedBy ?? input.myMemberId,
        source: 'qr',
        names: snapshot.names,
        iconUrls: snapshot.iconUrls,
        acceptedAt: current?.acceptedAt
          ? current.acceptedAt
          : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        ...(snap.exists
          ? {}
          : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true },
    );
  });
  const friendship = await getMemberFriendship(
    input.myMemberId,
    input.otherMemberId,
  );
  if (!friendship) throw new Error('友達接続に失敗しました');
  await ensureMemberFriendThread(friendship);
  return friendship;
}

/**
 * 全体チャットからの友達申請。相手の受付設定がオフなら送れない。
 * 相手から先に申請が来ていた場合は、相思相愛としてその場で承諾する。
 */
export async function requestMemberFriend(input: {
  myMemberId: string;
  otherMemberId: string;
  snapshot: MemberFriendSnapshot;
}): Promise<RequestFriendResult> {
  if (input.myMemberId === input.otherMemberId) {
    return { ok: false, reason: 'self' };
  }
  const ref = friendshipRef(input.myMemberId, input.otherMemberId);
  const outcome = await db.runTransaction(async (tx) => {
    const [friendshipSnap, settingsSnap] = await Promise.all([
      tx.get(ref),
      tx.get(settingsRef(input.otherMemberId)),
    ]);
    const current = friendshipSnap.exists
      ? parseMemberFriendship(friendshipSnap.id, friendshipSnap.data())
      : null;
    if (current?.status === 'accepted') {
      return { ok: true as const, accepted: true };
    }
    if (current?.status === 'pending') {
      if (current.requestedBy === input.myMemberId) {
        return { ok: true as const, accepted: false };
      }
      const snapshot = mergeSnapshot(snapshotOf(current), input.snapshot);
      tx.set(
        ref,
        {
          status: 'accepted',
          names: snapshot.names,
          iconUrls: snapshot.iconUrls,
          acceptedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      return { ok: true as const, accepted: true };
    }
    const settings = parseMemberFriendSettings(
      input.otherMemberId,
      settingsSnap.data(),
    );
    if (!settings.acceptRequests) {
      return { ok: false as const, reason: 'requests-off' as const };
    }
    tx.set(ref, {
      memberIds: [...[input.myMemberId, input.otherMemberId]].sort(),
      status: 'pending',
      requestedBy: input.myMemberId,
      source: 'request',
      names: input.snapshot.names,
      iconUrls: input.snapshot.iconUrls,
      acceptedAt: '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { ok: true as const, accepted: false };
  });
  if (!outcome.ok) return outcome;
  const friendship = await getMemberFriendship(
    input.myMemberId,
    input.otherMemberId,
  );
  if (!friendship) throw new Error('友達申請に失敗しました');
  if (friendship.status === 'accepted') {
    await ensureMemberFriendThread(friendship);
  }
  return { ok: true, friendship, accepted: outcome.accepted };
}

/** 届いた友達申請への承諾・辞退。自分宛ての申請中だけを扱う。 */
export async function respondMemberFriendRequest(input: {
  myMemberId: string;
  otherMemberId: string;
  accept: boolean;
  snapshot: MemberFriendSnapshot;
}): Promise<RespondFriendRequestResult> {
  const ref = friendshipRef(input.myMemberId, input.otherMemberId);
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists
      ? parseMemberFriendship(snap.id, snap.data())
      : null;
    if (
      !current ||
      current.status !== 'pending' ||
      current.requestedBy !== input.otherMemberId
    ) {
      return { ok: false as const, reason: 'not-found' as const };
    }
    if (!input.accept) {
      tx.delete(ref);
      return { ok: true as const, declined: true };
    }
    const snapshot = mergeSnapshot(snapshotOf(current), input.snapshot);
    tx.set(
      ref,
      {
        status: 'accepted',
        names: snapshot.names,
        iconUrls: snapshot.iconUrls,
        acceptedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { ok: true as const, declined: false };
  });
  if (!outcome.ok) return outcome;
  if (outcome.declined) return { ok: true, friendship: null };
  const friendship = await getMemberFriendship(
    input.myMemberId,
    input.otherMemberId,
  );
  if (!friendship) throw new Error('友達申請の承諾に失敗しました');
  await ensureMemberFriendThread(friendship);
  return { ok: true, friendship };
}

/**
 * 友達関係を削除する。関係ドキュメントが1つなので両者から消える。
 * 会話は履歴を残したまま両者から隠す（再接続で戻る）。
 */
export async function deleteMemberFriendship(
  myMemberId: string,
  otherMemberId: string,
): Promise<boolean> {
  const ref = friendshipRef(myMemberId, otherMemberId);
  const snap = await ref.get();
  if (!snap.exists || !parseMemberFriendship(snap.id, snap.data())) {
    return false;
  }
  const threadId = memberPairThreadId(myMemberId, otherMemberId);
  const threadRef = db.collection(MEMBER_CHAT_THREADS_COLLECTION).doc(threadId);
  const threadSnap = await threadRef.get();
  const batch = db.batch();
  batch.delete(ref);
  if (threadSnap.exists) {
    batch.update(threadRef, {
      hiddenForMemberIds: [...[myMemberId, otherMemberId]].sort(),
      unreadByMember: {},
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return true;
}
