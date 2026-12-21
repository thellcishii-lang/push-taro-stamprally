// lib/authenticator.ts
/**
 * Authenticator 連携（機種変更・端末故障時のデータ引き継ぎ）のサーバー側ヘルパー
 *
 * 参照元: app/api/authenticator/{status,start,confirm,recover,unlink}/route.ts
 * 初詣・町おこし（PR #57）・本家（Push-taro本体）と同じ方式・
 * 同じ検証規則で、本人キーとデータの置き場所だけスタンプラリーのモデルに
 * 合わせたもの。
 *
 * スタンプラリーの本人キーは端末認証の memberId（端末 uid の SHA-256 ハッシュ）。
 * 連携ドキュメントは他製品と同じ authenticator_links/{recoveryId} に置き、
 * 所有者は端末 uid（customerUid）で引き、引き継ぎの付け替えキーは
 * 確定時点の memberId を補助キーとして持つ（memberId は uid からも
 * 再導出できるため、補助キーが欠けていても uid から復元する）。
 *
 * SMS 認証（電話番号キー）のプロジェクトは対象外: 本人キーが電話番号の
 * ハッシュのため、機種変更しても同じ電話番号で認証すれば同じ memberId に
 * なり、引き継ぎ自体が不要。端末キーのデータしか無いため、この引き継ぎで
 * SMS プロジェクトのデータが動くこともない。
 *
 * データ:
 *   authenticator_links/{recoveryId} … 連携ドキュメント（ドキュメントID = 復旧ID）
 *     - customerUid / recoveryId / seedBase32 / status('pending'|'active')
 *     - memberId（連携確定時点の本人キー。引き継ぎ時の旧端末解決に使う）
 *     - failedAttempts / lockedUntil / lastVerifiedStep（試行制限とリプレイ防止）
 *     - createdAt / confirmedAt / updatedAt / lastRecoveredAt
 *   ※ seedBase32 は TOTP の性質上ハッシュ化できない（コード計算に原文が要る）。
 *     このコレクションは Firestore ルールでクライアント直アクセスが全面禁止され、
 *     Admin SDK 経由でしか触れない。API がシードを返すのは連携開始時の
 *     otpauth URI（QR表示用）の一度きりで、それ以外では絶対に返さない。
 *
 * 引き継ぎで「移動」するもの（旧 memberId → 新 memberId。コピーではない）:
 *   - ラリーごとの members（本人確認レコード）
 *   - ラリーごとの claims / redemptions（クーポンの取得・消込記録）
 *   - ラリーごとの stamps（スタンプ記録）と freeCoupons
 *     （達成特典・途中の特典・ログインボーナスの無料クーポン。
 *     統合で初めて達成・特典到達した分はここで発行する）
 *   - ラリーごとのガチャ（gachaDraws＋当選クーポン。移動は
 *     lib/event-gacha.ts の carryOverGacha に任せ、ここでは1項目として呼ぶ）
 *   - ラリーごとの reviews（レビュー。1人1店1件の本人記録のため、
 *     移動しないと新端末で同じ店に二重投稿できてしまう。写真の Storage
 *     上のファイルはそのまま残し、レビュー側の photoUrls は変えない）
 *   - ラリーごとの chatProfiles（チャットのアイコン）と、問い合わせ
 *     チャットのスレッド（chatThreads の memberId 付け替え。両端末に
 *     同じ相手の開いたスレッドがあれば発言を寄せて1本にする）
 *   - 購読者ドキュメントに載る進行状態（stampRound・ログインボーナスの
 *     連続日数など・お知らせの最終確認時刻）。購読そのものは移動しない
 *     ため、新端末がまだ登録前なら members の subscriberCarry に預け、
 *     新端末での再登録時に購読者ドキュメントへ復元する
 *     （lib/event-register.ts の登録処理が引き取る）
 *   - 友達関係（memberFriendships）と友達設定（memberFriendSettings）、
 *     参加者同士のチャット（memberChatThreads＋発言）。ペアのキーが
 *     変わるため、ドキュメントIDを作り直して発言ごと移す
 *   - 終了時に保持した問い合わせチャットの控え（portalChatThreads の
 *     memberId 付け替え）
 *   - portalMembers（参加先の逆引き）/ portalProfiles（ポータルの表示名等）
 * 移動しないもの:
 *   - subscribers のプッシュ購読そのもの（FCM トークン・言語別トピック）。
 *     旧端末の FCM トークン宛てに送り続けないため旧購読は削除し、新端末
 *     ではラリーごとに改めて登録してもらう（登録はタップ1回で、
 *     members 等は移動済みのため記録はそのまま使える）。
 *     入場用QRの保存内容（admissionQrContent）も購読者ドキュメントに
 *     載っているため一緒に消え、新端末では読み込み直しが必要。
 *   - 共通ポータル（push-taro.com）の参加先タイル。旧 memberId のタイルは
 *     削除を送る。新端末側のタイルは再登録時の同期で作り直される。
 *   - オープンチャット・お題への投稿（旧 memberId の帰属のまま残る。
 *     公開の場の発言は初詣と同じく付け替えない）。
 *   - 主催者・参加店・協賛のアカウント（メール・アクセスコード方式で
 *     端末に紐づかないため、機種変更の影響を受けない）。
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { authAdmin, db, messaging } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, localeTopic, parseStampMilestones } from './event';
import { SUPPORTED_LOCALES } from './i18n';
import { claimIdFor, memberIdForDevice } from './event-coupon';
import { subscriberTokens } from './event-register';
import { repointMemberAliases } from './member-alias';
import {
  EVENT_FREE_COUPONS_COLLECTION,
  EVENT_STAMPS_COLLECTION,
  buildStampRewardSnapshot,
  resolveCurrentRound,
  stampIdFor,
} from './event-stamp';
import { EVENT_REVIEWS_COLLECTION, reviewIdFor } from './event-review';
import {
  loginBonusStateFields,
  parseLoginBonusState,
  type LoginBonusState,
} from './event-login';
import {
  CHAT_MESSAGES_SUBCOLLECTION,
  CHAT_PROFILES_COLLECTION,
  CHAT_THREADS_COLLECTION,
} from './event-chat';
import { EVENT_GACHA_DRAWS_COLLECTION, carryOverGacha } from './event-gacha';
import {
  MEMBER_FRIENDSHIPS_COLLECTION,
  MEMBER_FRIEND_SETTINGS_COLLECTION,
  memberFriendshipId,
} from './member-friends';
import {
  MEMBER_CHAT_MESSAGES_SUBCOLLECTION,
  MEMBER_CHAT_THREADS_COLLECTION,
  PORTAL_CHAT_THREADS_COLLECTION,
  memberPairThreadId,
  sortedMemberPair,
} from './member-chat';
import {
  listPortalEventIds,
  PORTAL_MEMBERS_COLLECTION,
  PORTAL_PROFILES_COLLECTION,
} from './portal';
import { removeUnifiedPortalTile } from './portal-link';
import { getEvent } from './event-store';
import {
  formatRecoveryId,
  generateRecoveryId,
  generateTotpSecret,
  matchTotpStep,
  normalizeRecoveryId,
} from './totp';

export const AUTHENTICATOR_COLLECTION = 'authenticator_links';
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_DURATION_MS = 30 * 60 * 1000;

/**
 * 購読者ドキュメントの進行状態を、新端末の再登録まで預ける members の
 * フィールド名。書き手はこのファイルの引き継ぎ処理、引き取り手は
 * lib/event-register.ts の登録処理（再登録時に購読者ドキュメントへ
 * 復元して、このフィールドを消す）。
 */
export const SUBSCRIBER_CARRY_FIELD = 'subscriberCarry';

export interface MemberKeys {
  /** 端末認証の uid（連携ドキュメントの所有者キー） */
  uid: string;
  /** 本人キー（端末 uid のハッシュ） */
  memberId: string;
}

export interface AuthenticatorLink {
  ref: FirebaseFirestore.DocumentReference;
  recoveryId: string;
  customerUid: string;
  status: 'pending' | 'active';
  /** 連携確定時点の本人キー（引き継ぎ時の旧端末ドキュメント解決に使う） */
  memberId: string;
}

/** Authorization の ID トークンを検証して、uid と memberId を返す（失敗時は null） */
export async function getVerifiedIdentity(
  request: Request,
): Promise<MemberKeys | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice('Bearer '.length));
    if (typeof decoded.uid !== 'string' || !decoded.uid) return null;
    return { uid: decoded.uid, memberId: memberIdForDevice(decoded.uid) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 時刻ユーティリティ（純粋関数）
// ---------------------------------------------------------------------------

/** Firestore Timestamp / Date / 秒フィールド等をミリ秒に揃える */
export function toMillisValue(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  const v = value as Record<string, unknown> & { toMillis?: () => number };
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  return 0;
}

// ---------------------------------------------------------------------------
// 連携ドキュメントの取得・作成
// ---------------------------------------------------------------------------

async function findLinksByUid(customerUid: string): Promise<AuthenticatorLink[]> {
  const snapshot = await db
    .collection(AUTHENTICATOR_COLLECTION)
    .where('customerUid', '==', customerUid)
    .limit(10)
    .get();
  return snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      ref: doc.ref,
      recoveryId: doc.id,
      customerUid,
      status: (data.status === 'active' ? 'active' : 'pending') as 'pending' | 'active',
      memberId: typeof data.memberId === 'string' ? data.memberId : '',
    };
  });
}

/**
 * 連携の解除: その uid の連携ドキュメント（pending / active 両方）を全て削除する。
 * シードごと消えるため、解除後は復旧IDとコードによる引き継ぎはできなくなる。
 */
export async function deleteLinksByUid(customerUid: string): Promise<number> {
  const links = await findLinksByUid(customerUid);
  if (links.length === 0) return 0;
  const batch = db.batch();
  links.forEach((l) => batch.delete(l.ref));
  await batch.commit();
  return links.length;
}

export async function findActiveLinkByUid(customerUid: string): Promise<AuthenticatorLink | null> {
  const links = await findLinksByUid(customerUid);
  return links.find((l) => l.status === 'active') || null;
}

export async function findPendingLinkByUid(customerUid: string): Promise<AuthenticatorLink | null> {
  const links = await findLinksByUid(customerUid);
  return links.find((l) => l.status === 'pending') || null;
}

/**
 * 連携の準備（pending ドキュメント）を作成する。
 * 既存の pending は作り直しとして破棄する。active があれば呼び出し側で弾くこと。
 */
export async function createPendingLink(
  customerUid: string,
): Promise<{ recoveryId: string; seedBase32: string }> {
  const existing = await findLinksByUid(customerUid);
  const batch = db.batch();
  existing
    .filter((l) => l.status === 'pending')
    .forEach((l) => batch.delete(l.ref));

  let recoveryId = generateRecoveryId();
  for (let i = 0; i < 5; i++) {
    const snap = await db.collection(AUTHENTICATOR_COLLECTION).doc(recoveryId).get();
    if (!snap.exists) break;
    recoveryId = generateRecoveryId();
  }

  const seedBase32 = generateTotpSecret();
  batch.set(db.collection(AUTHENTICATOR_COLLECTION).doc(recoveryId), {
    customerUid,
    recoveryId,
    seedBase32,
    status: 'pending',
    memberId: '',
    failedAttempts: 0,
    lockedUntil: null,
    lastVerifiedStep: -1,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { recoveryId, seedBase32 };
}

// ---------------------------------------------------------------------------
// コード検証（試行制限・リプレイ防止つき）
// ---------------------------------------------------------------------------

export type VerifyResult =
  | { ok: true; step: number }
  | { ok: false; reason: 'not_found' | 'locked' | 'invalid' | 'replay'; lockedUntilMs?: number };

/**
 * 連携ドキュメントに対してコード検証を1回試行する（トランザクション）。
 * - ロック中（lockedUntil が未来）は検証せず 'locked'。
 * - コードが一致しても、使用済みステップ以下なら 'replay' として失敗に数える。
 * - 失敗が MAX_FAILED_ATTEMPTS に達したら LOCK_DURATION_MS の間ロックし、
 *   カウンタはリセットする（ロック明けは再び5回まで試せる）。
 * - 成功時はカウンタとロックをリセットし、lastVerifiedStep を進める。
 * onSuccessUpdates は成功時に同じトランザクションで追加適用する更新。
 */
export async function attemptLinkVerification(
  ref: FirebaseFirestore.DocumentReference,
  code: string,
  onSuccessUpdates?: Record<string, any>,
): Promise<VerifyResult> {
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return { ok: false, reason: 'not_found' } as const;
    const data = snap.data()!;
    const now = Date.now();

    const lockedUntilMs = toMillisValue(data.lockedUntil);
    if (lockedUntilMs > now) {
      return { ok: false, reason: 'locked', lockedUntilMs } as const;
    }

    const step = matchTotpStep(String(data.seedBase32 || ''), code, now, 1);
    const lastUsed = typeof data.lastVerifiedStep === 'number' ? data.lastVerifiedStep : -1;

    if (step === null || step <= lastUsed) {
      const attempts = (Number(data.failedAttempts) || 0) + 1;
      const updates: Record<string, any> = { updatedAt: FieldValue.serverTimestamp() };
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        updates.failedAttempts = 0;
        updates.lockedUntil = Timestamp.fromMillis(now + LOCK_DURATION_MS);
      } else {
        updates.failedAttempts = attempts;
      }
      transaction.update(ref, updates);
      return { ok: false, reason: step === null ? 'invalid' : 'replay' } as const;
    }

    transaction.update(ref, {
      failedAttempts: 0,
      lockedUntil: null,
      lastVerifiedStep: step,
      updatedAt: FieldValue.serverTimestamp(),
      ...(onSuccessUpdates || {}),
    });
    return { ok: true, step } as const;
  });
}

/** 連携の確定（pending → active）。コード検証と同一トランザクションで状態を進める */
export async function confirmLink(
  link: AuthenticatorLink,
  code: string,
  keys: { memberId: string },
): Promise<VerifyResult> {
  return attemptLinkVerification(link.ref, code, {
    status: 'active',
    confirmedAt: FieldValue.serverTimestamp(),
    memberId: keys.memberId,
  });
}

/** 引き継ぎ時のコード検証（連携ドキュメント側の状態だけを進める） */
export async function verifyRecoveryCode(
  recoveryIdRaw: string,
  code: string,
): Promise<{ result: VerifyResult; link: AuthenticatorLink | null }> {
  const recoveryId = normalizeRecoveryId(recoveryIdRaw);
  const ref = db.collection(AUTHENTICATOR_COLLECTION).doc(recoveryId);
  const snap = await ref.get();
  if (!snap.exists) return { result: { ok: false, reason: 'not_found' }, link: null };
  const data = snap.data()!;
  if (data.status !== 'active') {
    return { result: { ok: false, reason: 'not_found' }, link: null };
  }
  const link: AuthenticatorLink = {
    ref,
    recoveryId,
    customerUid: String(data.customerUid || ''),
    status: 'active',
    memberId: typeof data.memberId === 'string' ? data.memberId : '',
  };
  const result = await attemptLinkVerification(ref, code);
  return { result, link };
}

/** 引き継ぎ完了後に、連携ドキュメントの所有者を新しい端末へ付け替える */
export async function retargetLink(
  link: AuthenticatorLink,
  newKeys: MemberKeys,
): Promise<void> {
  await link.ref.update({
    customerUid: newKeys.uid,
    memberId: newKeys.memberId,
    lastRecoveredAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

// ---------------------------------------------------------------------------
// 購読者ドキュメントの進行状態（純粋関数）
// ---------------------------------------------------------------------------

/** 購読者ドキュメントに載る、参加者の進行状態のうち引き継ぐ分 */
export interface SubscriberProgress {
  /** スタンプラリーの現在の周（未保存なら null） */
  stampRound: number | null;
  /** ログインボーナスの状態 */
  login: LoginBonusState;
  /** お知らせの最終確認時刻（ISO 文字列。未確認なら null） */
  lastNoticeSeenAt: string | null;
}

function validStampRound(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? value
    : null;
}

function progressFromFields(
  data: Record<string, unknown> | undefined | null,
): SubscriberProgress {
  return {
    stampRound: validStampRound(data?.stampRound),
    login: parseLoginBonusState(
      data as FirebaseFirestore.DocumentData | undefined | null,
    ),
    lastNoticeSeenAt:
      typeof data?.lastNoticeSeenAt === 'string' && data.lastNoticeSeenAt
        ? data.lastNoticeSeenAt
        : null,
  };
}

/**
 * 進行状態を読む。購読者ドキュメントがあればそれが正で、無ければ
 * members に預けた subscriberCarry（前回の引き継ぎで再登録前に
 * 預けられた分）から読む。
 */
export function readSubscriberProgress(
  subscriberData: Record<string, unknown> | undefined | null,
  memberData: Record<string, unknown> | undefined | null,
): SubscriberProgress {
  if (subscriberData) return progressFromFields(subscriberData);
  const carry = memberData?.[SUBSCRIBER_CARRY_FIELD];
  return progressFromFields(
    carry && typeof carry === 'object'
      ? (carry as Record<string, unknown>)
      : null,
  );
}

function hasLoginProgress(state: LoginBonusState): boolean {
  return (
    state.countInCycle > 0 ||
    state.lastCheckinDate !== null ||
    state.cyclesCompleted > 0 ||
    state.totalEarned > 0
  );
}

/**
 * ログインボーナス状態のマージ（純粋関数）。
 * 連続日数（countInCycle / lastCheckinDate）は最終チェックイン日が
 * 新しい側を正とし、同日なら大きい方を採る。完了サイクル数・累計は
 * 両端末で同じサイクルを二重に数えないよう最大値を採り、統合後の
 * ログインクーポンのサイクル番号とも矛盾しないよう下限を合わせる。
 */
export function mergeLoginStates(
  oldState: LoginBonusState,
  newState: LoginBonusState,
  mergedLoginCouponRounds: number[],
): LoginBonusState {
  const oldDate = oldState.lastCheckinDate ?? '';
  const newDate = newState.lastCheckinDate ?? '';
  let winner: LoginBonusState;
  if (oldDate > newDate) {
    winner = oldState;
  } else if (newDate > oldDate) {
    winner = newState;
  } else {
    winner =
      oldState.countInCycle > newState.countInCycle ? oldState : newState;
  }
  const maxRound =
    mergedLoginCouponRounds.length > 0
      ? Math.max(...mergedLoginCouponRounds)
      : 0;
  const distinctRounds = new Set(mergedLoginCouponRounds).size;
  return {
    countInCycle: winner.countInCycle,
    lastCheckinDate: winner.lastCheckinDate,
    cyclesCompleted: Math.max(
      oldState.cyclesCompleted,
      newState.cyclesCompleted,
      maxRound,
    ),
    totalEarned: Math.max(
      oldState.totalEarned,
      newState.totalEarned,
      distinctRounds,
    ),
  };
}

/**
 * スタンプ統合後の現在の周と、統合で初めて達成した周の解決（純粋関数）。
 * - 現在の周は、保存済みの周（両端末分）とスタンプ実績から復元した周の
 *   大きい方。
 * - 統合したスタンプで達成個数に届いたのに、その周の達成特典クーポンが
 *   まだ無い周は「統合で達成した周」として返す（呼び出し側が発行する）。
 *   通常は達成した端末側で発行済みのため、ここで出るのは両端末で
 *   同じ周を別々に集めていた場合だけ。
 */
export function resolveMergedStampRound(
  storedRounds: Array<number | null>,
  mergedStampRounds: number[],
  goalCount: number,
  stampCouponRounds: Set<number>,
): { round: number; issueRounds: number[] } {
  const stored = storedRounds.filter(
    (r): r is number => r !== null && r >= 1,
  );
  const fromStamps =
    goalCount > 0
      ? resolveCurrentRound(undefined, mergedStampRounds, goalCount)
      : mergedStampRounds.length > 0
        ? Math.max(...mergedStampRounds)
        : 1;
  let round = Math.max(1, fromStamps, ...stored);
  const issueRounds: number[] = [];
  if (goalCount > 0) {
    const counts = new Map<number, number>();
    mergedStampRounds.forEach((r) => counts.set(r, (counts.get(r) ?? 0) + 1));
    for (const r of [...counts.keys()].sort((a, b) => a - b)) {
      if ((counts.get(r) ?? 0) >= goalCount && !stampCouponRounds.has(r)) {
        issueRounds.push(r);
      }
    }
    if (issueRounds.length > 0) {
      round = Math.max(round, Math.max(...issueRounds) + 1);
    }
  }
  return { round, issueRounds };
}

/**
 * 統合で初めて到達した途中の特典（マイルストーン）の解決（純粋関数）。
 * 統合後の周ごとのスタンプ数が特典の到達個数以上で、その周・その個数の
 * 特典クーポン（milestoneCount の印）がまだ無いものを返す。
 * 通常の付与時（lib/event-stamp.ts の grantStamp）と同じ判定で、
 * 両端末で同じ周を別々に集めていた場合だけここで発行対象になる。
 */
export function resolveMergedMilestones(
  mergedStampRounds: number[],
  milestoneCounts: number[],
  issuedMilestoneKeys: Set<string>,
): Array<{ round: number; count: number }> {
  const counts = new Map<number, number>();
  mergedStampRounds.forEach((r) => counts.set(r, (counts.get(r) ?? 0) + 1));
  const issues: Array<{ round: number; count: number }> = [];
  for (const round of [...counts.keys()].sort((a, b) => a - b)) {
    for (const count of [...milestoneCounts].sort((a, b) => a - b)) {
      if (
        (counts.get(round) ?? 0) >= count &&
        !issuedMilestoneKeys.has(`${round}:${count}`)
      ) {
        issues.push({ round, count });
      }
    }
  }
  return issues;
}

/** 進行状態を購読者ドキュメントの項目名に写す（中身がある項目だけ） */
function progressFields(progress: SubscriberProgress): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (progress.stampRound !== null) fields.stampRound = progress.stampRound;
  if (hasLoginProgress(progress.login)) {
    Object.assign(fields, loginBonusStateFields(progress.login));
  }
  if (progress.lastNoticeSeenAt) {
    fields.lastNoticeSeenAt = progress.lastNoticeSeenAt;
  }
  return fields;
}

/**
 * 再登録時に subscriberCarry から購読者ドキュメントへ復元する項目
 * （純粋関数）。既存の購読者ドキュメントにある項目はそちらを正とし、
 * 欠けている項目だけを預かり分から補う（お知らせ最終確認時刻だけは
 * 新しい方を採る）。
 */
export function subscriberCarryRestoreFields(
  carry: unknown,
  existing: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!carry || typeof carry !== 'object') return {};
  const carried = progressFromFields(carry as Record<string, unknown>);
  const current = progressFromFields(existing);
  const fields: Record<string, unknown> = {};
  if (carried.stampRound !== null && current.stampRound === null) {
    fields.stampRound = carried.stampRound;
  }
  if (hasLoginProgress(carried.login) && !hasLoginProgress(current.login)) {
    Object.assign(fields, loginBonusStateFields(carried.login));
  }
  if (
    carried.lastNoticeSeenAt &&
    (!current.lastNoticeSeenAt ||
      carried.lastNoticeSeenAt > current.lastNoticeSeenAt)
  ) {
    fields.lastNoticeSeenAt = carried.lastNoticeSeenAt;
  }
  return fields;
}

// ---------------------------------------------------------------------------
// ペア文書（友達関係・参加者同士チャット）の付け替え（純粋関数）
// ---------------------------------------------------------------------------

/** memberId をキーにした控え（表示名・アイコン・未読数）のキーを付け替える */
export function remapMemberRecord<T>(
  record: Record<string, T> | undefined | null,
  oldMemberId: string,
  newMemberId: string,
): Record<string, T> {
  const result: Record<string, T> = {};
  if (!record || typeof record !== 'object') return result;
  for (const [key, value] of Object.entries(record)) {
    result[key === oldMemberId ? newMemberId : key] = value;
  }
  return result;
}

function remapMemberList(
  list: unknown,
  oldMemberId: string,
  newMemberId: string,
): string[] {
  if (!Array.isArray(list)) return [];
  const result = list
    .filter((v): v is string => typeof v === 'string' && v !== '')
    .map((v) => (v === oldMemberId ? newMemberId : v));
  return [...new Set(result)];
}

/**
 * 友達関係ドキュメントの統合（純粋関数）。
 * 旧端末の関係を新 memberId のペアへ付け替えた形と、新端末に既にある
 * 同じ相手との関係を1つに寄せる。承諾済み（accepted）が申請中
 * （pending）に勝ち、表示名・アイコンの控えは新しい方の記録を正として
 * 欠けた分を補う。createdAt は古い方を残す。
 */
export function mergeFriendshipRecords(
  oldData: Record<string, unknown>,
  newData: Record<string, unknown> | null,
  oldMemberId: string,
  newMemberId: string,
  otherMemberId: string,
): Record<string, unknown> {
  const remappedOld: Record<string, unknown> = {
    ...oldData,
    memberIds: sortedMemberPair(newMemberId, otherMemberId),
    requestedBy:
      oldData.requestedBy === oldMemberId ? newMemberId : oldData.requestedBy,
    names: remapMemberRecord(
      oldData.names as Record<string, string> | undefined,
      oldMemberId,
      newMemberId,
    ),
    iconUrls: remapMemberRecord(
      oldData.iconUrls as Record<string, string> | undefined,
      oldMemberId,
      newMemberId,
    ),
  };
  if (!newData) return remappedOld;
  const accepted =
    oldData.status === 'accepted' || newData.status === 'accepted';
  const oldUpdated = toMillisValue(oldData.updatedAt);
  const newUpdated = toMillisValue(newData.updatedAt);
  const winner = oldUpdated > newUpdated ? remappedOld : { ...newData };
  const loser = oldUpdated > newUpdated ? { ...newData } : remappedOld;
  const oldCreated = toMillisValue(oldData.createdAt);
  const newCreated = toMillisValue(newData.createdAt);
  return {
    ...loser,
    ...winner,
    memberIds: sortedMemberPair(newMemberId, otherMemberId),
    status: accepted ? 'accepted' : 'pending',
    names: {
      ...remapMemberRecord(
        loser.names as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
      ...remapMemberRecord(
        winner.names as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
    },
    iconUrls: {
      ...remapMemberRecord(
        loser.iconUrls as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
      ...remapMemberRecord(
        winner.iconUrls as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
    },
    createdAt:
      oldCreated > 0 && (newCreated === 0 || oldCreated < newCreated)
        ? oldData.createdAt
        : newData.createdAt,
  };
}

export interface MemberThreadMessageDoc {
  id: string;
  data: Record<string, unknown>;
}

/**
 * 参加者同士スレッドの統合（純粋関数）。
 * 旧端末のスレッドを新 memberId のペアへ付け替え、新端末に既にある
 * 同じ相手のスレッドと発言を寄せる。発言は ID で和集合を取り、
 * 発言者（senderMemberId）は付け替える。最終発言の表示は統合後の
 * 最新発言から作り直し、未読数は「自分宛て」は両端末分を合計、
 * 「相手宛て」は大きい方を採る（発言単位の既読は持たないため）。
 */
export function mergeMemberThreadRecords(
  oldThread: Record<string, unknown>,
  oldMessages: MemberThreadMessageDoc[],
  newThread: Record<string, unknown> | null,
  newMessages: MemberThreadMessageDoc[],
  oldMemberId: string,
  newMemberId: string,
  otherMemberId: string,
): { thread: Record<string, unknown>; messages: MemberThreadMessageDoc[] } {
  const remapMessage = (m: MemberThreadMessageDoc): MemberThreadMessageDoc => ({
    id: m.id,
    data: {
      ...m.data,
      senderMemberId:
        m.data.senderMemberId === oldMemberId
          ? newMemberId
          : m.data.senderMemberId,
    },
  });
  const byId = new Map<string, MemberThreadMessageDoc>();
  newMessages.forEach((m) => byId.set(m.id, remapMessage(m)));
  oldMessages.forEach((m) => {
    if (!byId.has(m.id)) byId.set(m.id, remapMessage(m));
  });
  const messages = [...byId.values()].sort(
    (a, b) =>
      toMillisValue(a.data.createdAt) - toMillisValue(b.data.createdAt) ||
      a.id.localeCompare(b.id),
  );
  const last = messages[messages.length - 1];

  const oldUnread = remapMemberRecord(
    oldThread.unreadByMember as Record<string, number> | undefined,
    oldMemberId,
    newMemberId,
  );
  const newUnread = remapMemberRecord(
    newThread?.unreadByMember as Record<string, number> | undefined,
    oldMemberId,
    newMemberId,
  );
  const unreadByMember: Record<string, number> = {};
  const myUnread = (oldUnread[newMemberId] ?? 0) + (newUnread[newMemberId] ?? 0);
  if (myUnread > 0) unreadByMember[newMemberId] = myUnread;
  const otherUnread = Math.max(
    oldUnread[otherMemberId] ?? 0,
    newUnread[otherMemberId] ?? 0,
  );
  if (otherUnread > 0) unreadByMember[otherMemberId] = otherUnread;

  const oldCreated = toMillisValue(oldThread.createdAt);
  const newCreated = toMillisValue(newThread?.createdAt);
  const sharedEventIds = [
    ...new Set([
      ...remapMemberList(oldThread.sharedEventIds, oldMemberId, newMemberId),
      ...remapMemberList(newThread?.sharedEventIds, oldMemberId, newMemberId),
    ]),
  ].sort();
  const hiddenForMemberIds = [
    ...new Set([
      ...remapMemberList(oldThread.hiddenForMemberIds, oldMemberId, newMemberId),
      ...remapMemberList(newThread?.hiddenForMemberIds, oldMemberId, newMemberId),
    ]),
  ].filter((id) => id === newMemberId || id === otherMemberId);

  const thread: Record<string, unknown> = {
    ...(newThread ?? {}),
    ...oldThread,
    memberIds: sortedMemberPair(newMemberId, otherMemberId),
    names: {
      ...remapMemberRecord(
        oldThread.names as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
      ...remapMemberRecord(
        newThread?.names as Record<string, string> | undefined,
        oldMemberId,
        newMemberId,
      ),
    },
    sharedEventIds,
    lastMessageText:
      typeof last?.data.text === 'string'
        ? last.data.text
        : ((newThread?.lastMessageText as string) ??
          (oldThread.lastMessageText as string) ??
          ''),
    lastSenderMemberId:
      typeof last?.data.senderMemberId === 'string'
        ? last.data.senderMemberId
        : '',
    lastMessageAt: last?.data.createdAt ?? oldThread.lastMessageAt ?? null,
    unreadByMember,
    hiddenForMemberIds,
    createdAt:
      oldCreated > 0 && (newCreated === 0 || oldCreated < newCreated)
        ? oldThread.createdAt
        : (newThread?.createdAt ?? oldThread.createdAt),
    updatedAt: FieldValue.serverTimestamp(),
  };
  return { thread, messages };
}

// ---------------------------------------------------------------------------
// データの付け替え
// ---------------------------------------------------------------------------

function eventRef(eventId: string) {
  return db.collection('events').doc(eventId);
}

/**
 * 引き継ぎ対象のラリー ID を集める。
 * 正は参加先の逆引き（portalMembers/{memberId}）で、登録のたびに積まれる。
 * ただし逆引きへの記録は登録処理側でベストエフォート（失敗しても登録は
 * 成立する）のため、取りこぼし防止に全ラリーの本人データの有無も
 * 確かめる。スタンプ・無料クーポン・レビュー・ガチャ・クーポン取得記録は
 * リセット・終了削除の対象外の台帳で、members が消えた後も残りうるため、
 * そちらも探す。引き継ぎは稀な操作なので、読み取り回数より正確さを取る。
 */
async function discoverTransferEventIds(oldMemberId: string): Promise<string[]> {
  const ids = new Set<string>(await listPortalEventIds(oldMemberId));
  const eventsSnap = await db.collection('events').get();
  await Promise.all(
    eventsSnap.docs.map(async (doc) => {
      if (ids.has(doc.id)) return;
      const base = doc.ref;
      const memberSnap = await base
        .collection(EVENT_SUBCOLLECTIONS.members)
        .doc(oldMemberId)
        .get();
      if (memberSnap.exists) {
        ids.add(doc.id);
        return;
      }
      const subSnap = await base
        .collection(EVENT_SUBCOLLECTIONS.subscribers)
        .doc(oldMemberId)
        .get();
      if (subSnap.exists) {
        ids.add(doc.id);
        return;
      }
      const gachaSnap = await base
        .collection(EVENT_GACHA_DRAWS_COLLECTION)
        .doc(oldMemberId)
        .get();
      if (gachaSnap.exists) {
        ids.add(doc.id);
        return;
      }
      const probes = [
        EVENT_STAMPS_COLLECTION,
        EVENT_FREE_COUPONS_COLLECTION,
        EVENT_REVIEWS_COLLECTION,
        EVENT_SUBCOLLECTIONS.claims,
        CHAT_THREADS_COLLECTION,
      ];
      for (const collection of probes) {
        const snap = await base
          .collection(collection)
          .where('memberId', '==', oldMemberId)
          .limit(1)
          .get();
        if (!snap.empty) {
          ids.add(doc.id);
          return;
        }
      }
    }),
  );
  return Array.from(ids);
}

type DocSnap = FirebaseFirestore.QueryDocumentSnapshot | FirebaseFirestore.DocumentSnapshot;

/**
 * バッチ書き込みの蓄積（Firestore の上限 500 件/バッチを超えないよう、
 * 400 件ごとに自動でコミットする）。スタンプ・クーポン記録が多い
 * 参加者でも1ラリー分を安全に付け替えられるようにするためのもの。
 */
class BatchWriter {
  private batch = db.batch();
  private pending = 0;

  private async push(apply: (batch: FirebaseFirestore.WriteBatch) => void): Promise<void> {
    apply(this.batch);
    this.pending += 1;
    if (this.pending >= 400) {
      await this.batch.commit();
      this.batch = db.batch();
      this.pending = 0;
    }
  }

  async set(
    ref: FirebaseFirestore.DocumentReference,
    data: Record<string, unknown>,
    options?: FirebaseFirestore.SetOptions,
  ): Promise<void> {
    await this.push((b) =>
      options ? b.set(ref, data, options) : b.set(ref, data),
    );
  }

  async update(
    ref: FirebaseFirestore.DocumentReference,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.push((b) => b.update(ref, data));
  }

  async delete(ref: FirebaseFirestore.DocumentReference): Promise<void> {
    await this.push((b) => b.delete(ref));
  }

  async flush(): Promise<void> {
    if (this.pending > 0) {
      await this.batch.commit();
      this.batch = db.batch();
      this.pending = 0;
    }
  }
}

function freeCouponKind(data: Record<string, unknown>): 'stamp' | 'login' | 'gacha' {
  return data.kind === 'login' ? 'login' : data.kind === 'gacha' ? 'gacha' : 'stamp';
}

function freeCouponRound(data: Record<string, unknown>): number {
  return typeof data.round === 'number' && Number.isInteger(data.round)
    ? data.round
    : 0;
}

function freeCouponMilestoneCount(data: Record<string, unknown>): number | null {
  return typeof data.milestoneCount === 'number' &&
    Number.isInteger(data.milestoneCount)
    ? data.milestoneCount
    : null;
}

/** 無料クーポンの突き合わせキー（発行元×周×途中の特典の印） */
function freeCouponKey(data: Record<string, unknown>): string {
  return `${freeCouponKind(data)}:${freeCouponRound(data)}:${freeCouponMilestoneCount(data) ?? ''}`;
}

/**
 * 1ラリー分の本人データを旧 memberId から新 memberId へ移動する。
 * 戻り値は「このラリーに旧データがあったか」と、旧端末のプッシュ
 * トークン（トピック解除用。購読ドキュメント自体は削除する）。
 */
async function transferEventMemberData(
  eventId: string,
  oldKeys: MemberKeys,
  newKeys: MemberKeys,
): Promise<{ hadData: boolean; oldTokens: string[] }> {
  const base = eventRef(eventId);
  const membersRef = base.collection(EVENT_SUBCOLLECTIONS.members);
  const subscribersRef = base.collection(EVENT_SUBCOLLECTIONS.subscribers);
  const claimsRef = base.collection(EVENT_SUBCOLLECTIONS.claims);
  const redemptionsRef = base.collection(EVENT_SUBCOLLECTIONS.redemptions);
  const stampsRef = base.collection(EVENT_STAMPS_COLLECTION);
  const freeCouponsRef = base.collection(EVENT_FREE_COUPONS_COLLECTION);
  const reviewsRef = base.collection(EVENT_REVIEWS_COLLECTION);
  const chatProfilesRef = base.collection(CHAT_PROFILES_COLLECTION);
  const chatThreadsRef = base.collection(CHAT_THREADS_COLLECTION);
  const gachaDrawsRef = base.collection(EVENT_GACHA_DRAWS_COLLECTION);

  const oldMemberRef = membersRef.doc(oldKeys.memberId);
  const newMemberRef = membersRef.doc(newKeys.memberId);
  const oldSubRef = subscribersRef.doc(oldKeys.memberId);
  const newSubRef = subscribersRef.doc(newKeys.memberId);
  const oldChatRef = chatProfilesRef.doc(oldKeys.memberId);
  const newChatRef = chatProfilesRef.doc(newKeys.memberId);

  const event = await getEvent(eventId).catch(() => null);
  const goalCount = event?.stampGoalCount ?? 0;

  const [
    oldMemberSnap,
    newMemberSnap,
    oldSubSnap,
    newSubSnap,
    oldChatSnap,
    newChatSnap,
    oldGachaSnap,
    oldClaimsSnap,
    newClaimsSnap,
    oldRedemptionsSnap,
    newRedemptionsSnap,
    oldStampsSnap,
    newStampsSnap,
    oldFreeSnap,
    newFreeSnap,
    oldReviewsSnap,
    newReviewsSnap,
    oldThreadsSnap,
    newThreadsSnap,
  ] = await Promise.all([
    oldMemberRef.get(),
    newMemberRef.get(),
    oldSubRef.get(),
    newSubRef.get(),
    oldChatRef.get(),
    newChatRef.get(),
    gachaDrawsRef.doc(oldKeys.memberId).get(),
    claimsRef.where('memberId', '==', oldKeys.memberId).get(),
    claimsRef.where('memberId', '==', newKeys.memberId).get(),
    redemptionsRef.where('memberId', '==', oldKeys.memberId).get(),
    redemptionsRef.where('memberId', '==', newKeys.memberId).get(),
    stampsRef.where('memberId', '==', oldKeys.memberId).get(),
    stampsRef.where('memberId', '==', newKeys.memberId).get(),
    freeCouponsRef.where('memberId', '==', oldKeys.memberId).get(),
    freeCouponsRef.where('memberId', '==', newKeys.memberId).get(),
    reviewsRef.where('memberId', '==', oldKeys.memberId).get(),
    reviewsRef.where('memberId', '==', newKeys.memberId).get(),
    chatThreadsRef.where('memberId', '==', oldKeys.memberId).get(),
    chatThreadsRef.where('memberId', '==', newKeys.memberId).get(),
  ]);

  const hadData =
    oldMemberSnap.exists ||
    oldSubSnap.exists ||
    oldChatSnap.exists ||
    oldGachaSnap.exists ||
    oldClaimsSnap.docs.length > 0 ||
    oldRedemptionsSnap.docs.length > 0 ||
    oldStampsSnap.docs.length > 0 ||
    oldFreeSnap.docs.length > 0 ||
    oldReviewsSnap.docs.length > 0 ||
    oldThreadsSnap.docs.length > 0;

  const batch = new BatchWriter();

  // ── スタンプ（周×参加店で突き合わせ、押した日時が古い方を残す） ──
  const newStampsByKey = new Map<string, DocSnap>();
  newStampsSnap.docs.forEach((doc) => {
    const data = doc.data();
    newStampsByKey.set(`${freeCouponRound(data)}:${String(data.exhibitorId ?? '')}`, doc);
  });
  const mergedStampRounds: number[] = [];
  newStampsSnap.docs.forEach((doc) => {
    mergedStampRounds.push(freeCouponRound(doc.data()));
  });
  for (const oldStamp of oldStampsSnap.docs) {
    const data = oldStamp.data();
    const round = freeCouponRound(data);
    const exhibitorId = String(data.exhibitorId ?? '');
    const targetRef = stampsRef.doc(stampIdFor(newKeys.memberId, round, exhibitorId));
    const existing = newStampsByKey.get(`${round}:${exhibitorId}`);
    if (!existing) {
      await batch.set(targetRef, { ...data, memberId: newKeys.memberId });
      mergedStampRounds.push(round);
    } else if (
      toMillisValue(data.grantedAt) > 0 &&
      (toMillisValue((existing.data() ?? {}).grantedAt) === 0 ||
        toMillisValue(data.grantedAt) <
          toMillisValue((existing.data() ?? {}).grantedAt))
    ) {
      // 同じ周・同じ店のスタンプが両端末にある場合は、先に押した方を残す
      await batch.set(targetRef, { ...data, memberId: newKeys.memberId });
    }
    await batch.delete(oldStamp.ref);
  }

  // ── 無料クーポン（発行元×周×途中の特典の印で突き合わせる） ──
  // ドキュメントIDはランダムなため、移動は memberId の付け替えで済む。
  // 両端末に同じ発行元・同じ周・同じ印のクーポンがある場合は1枚に寄せる
  // （使用済みが勝ち、両方未使用なら発行が古い方を残す）。
  // ガチャ当選クーポンはここでは触らない（carryOverGacha が抽選記録と
  // 一緒に移すため、二重に扱うと当選の対応が壊れる）。
  const newFreeByKey = new Map<string, DocSnap>();
  newFreeSnap.docs.forEach((doc) => {
    const data = doc.data();
    if (freeCouponKind(data) === 'gacha') return;
    newFreeByKey.set(freeCouponKey(data), doc);
  });
  const stampCouponRounds = new Set<number>();
  const loginCouponRounds: number[] = [];
  const issuedMilestoneKeys = new Set<string>();
  const recordCouponRound = (data: Record<string, unknown>) => {
    if (freeCouponKind(data) === 'login') {
      loginCouponRounds.push(freeCouponRound(data));
    } else if (freeCouponKind(data) === 'stamp') {
      const milestone = freeCouponMilestoneCount(data);
      if (milestone !== null) {
        issuedMilestoneKeys.add(`${freeCouponRound(data)}:${milestone}`);
      } else {
        stampCouponRounds.add(freeCouponRound(data));
      }
    }
  };
  newFreeSnap.docs.forEach((doc) => recordCouponRound(doc.data()));
  for (const oldFree of oldFreeSnap.docs) {
    const data = oldFree.data();
    if (freeCouponKind(data) === 'gacha') continue;
    const key = freeCouponKey(data);
    const existing = newFreeByKey.get(key);
    if (!existing) {
      await batch.update(oldFree.ref, { memberId: newKeys.memberId });
      recordCouponRound(data);
      continue;
    }
    const existingData = existing.data() ?? {};
    const oldUsed = data.status === 'used';
    const newUsed = existingData.status === 'used';
    let keepOld: boolean;
    if (oldUsed !== newUsed) {
      keepOld = oldUsed;
    } else {
      const oldIssued = toMillisValue(data.issuedAt);
      const newIssued = toMillisValue(existingData.issuedAt);
      keepOld = oldIssued > 0 && (newIssued === 0 || oldIssued < newIssued);
    }
    if (keepOld) {
      await batch.update(oldFree.ref, { memberId: newKeys.memberId });
      await batch.delete(existing.ref);
    } else {
      await batch.delete(oldFree.ref);
    }
  }

  // ── 進行状態（スタンプの周・ログインボーナス・お知らせ最終確認） ──
  const oldProgress = readSubscriberProgress(
    oldSubSnap.exists ? oldSubSnap.data() : null,
    oldMemberSnap.exists ? oldMemberSnap.data() : null,
  );
  const newProgress = readSubscriberProgress(
    newSubSnap.exists ? newSubSnap.data() : null,
    newMemberSnap.exists ? newMemberSnap.data() : null,
  );
  const { round: mergedRound, issueRounds } = resolveMergedStampRound(
    [oldProgress.stampRound, newProgress.stampRound],
    mergedStampRounds,
    goalCount,
    stampCouponRounds,
  );
  // 統合で初めて達成した周の達成特典クーポンを発行する（達成した
  // 端末側で発行済みの周は issueRounds に入らない）
  if (event) {
    const reward = buildStampRewardSnapshot(event);
    for (const r of issueRounds) {
      await batch.set(freeCouponsRef.doc(), {
        memberId: newKeys.memberId,
        kind: 'stamp',
        round: r,
        rewardType: reward.rewardType,
        benefitText: reward.benefitText,
        useFrom: reward.useFrom,
        useUntil: reward.useUntil,
        status: 'active',
        issuedAt: FieldValue.serverTimestamp(),
      });
    }
    // 統合で初めて到達した途中の特典も同じく発行する
    const milestones = parseStampMilestones(event.stampMilestones);
    const milestoneIssues = resolveMergedMilestones(
      mergedStampRounds,
      milestones.map((m) => m.count),
      issuedMilestoneKeys,
    );
    for (const issue of milestoneIssues) {
      const milestone = milestones.find((m) => m.count === issue.count);
      if (!milestone) continue;
      await batch.set(freeCouponsRef.doc(), {
        memberId: newKeys.memberId,
        kind: 'stamp',
        round: issue.round,
        milestoneCount: milestone.count,
        ...buildStampRewardSnapshot({
          stampRewardType: milestone.rewardType,
          stampBenefitText: milestone.benefitText,
          stampRewardUseFrom: milestone.useFrom,
          stampRewardUseUntil: milestone.useUntil,
        }),
        status: 'active',
        issuedAt: FieldValue.serverTimestamp(),
      });
    }
  }
  const mergedProgress: SubscriberProgress = {
    stampRound:
      mergedStampRounds.length > 0 ||
      oldProgress.stampRound !== null ||
      newProgress.stampRound !== null
        ? mergedRound
        : null,
    login: mergeLoginStates(oldProgress.login, newProgress.login, loginCouponRounds),
    lastNoticeSeenAt:
      [oldProgress.lastNoticeSeenAt, newProgress.lastNoticeSeenAt]
        .filter((v): v is string => v !== null)
        .sort()
        .pop() ?? null,
  };
  const mergedFields = progressFields(mergedProgress);

  // ── members（本人確認レコード）と進行状態の預け先 ──
  // 新端末が登録済み（購読者ドキュメントあり）なら進行状態はそちらへ
  // 直接書き、未登録なら members の subscriberCarry に預けて再登録時に
  // 復元する（購読者ドキュメントを先に作ると「登録済み」判定になり、
  // プッシュの再登録案内が出なくなってしまうため）。
  const carryFields =
    !newSubSnap.exists && Object.keys(mergedFields).length > 0
      ? mergedFields
      : null;
  const memberUpdates: Record<string, unknown> = {
    authMethod: 'device',
    deviceUid: newKeys.uid,
    lastRegisteredAt: FieldValue.serverTimestamp(),
  };
  if (oldMemberSnap.exists && newMemberSnap.exists) {
    // 登録日時は古い方（= その人の最初の登録）を引き継ぐ
    const oldCreated = toMillisValue(oldMemberSnap.data()?.createdAt);
    const newCreated = toMillisValue(newMemberSnap.data()?.createdAt);
    if (oldCreated > 0 && (newCreated === 0 || oldCreated < newCreated)) {
      memberUpdates.createdAt = oldMemberSnap.data()?.createdAt;
    }
  }
  if (newSubSnap.exists) {
    // 購読者側へ書いた進行状態が正。members 側の預かり分は役目を終える
    memberUpdates[SUBSCRIBER_CARRY_FIELD] = FieldValue.delete();
  } else if (carryFields) {
    memberUpdates[SUBSCRIBER_CARRY_FIELD] = carryFields;
  }

  if (oldMemberSnap.exists) {
    if (newMemberSnap.exists) {
      await batch.update(newMemberRef, memberUpdates);
    } else {
      const baseData = { ...(oldMemberSnap.data() ?? {}) };
      delete baseData[SUBSCRIBER_CARRY_FIELD];
      await batch.set(newMemberRef, { ...baseData, ...memberUpdates });
    }
    await batch.delete(oldMemberRef);
  } else if (newMemberSnap.exists) {
    if (carryFields || newSubSnap.exists) {
      await batch.update(newMemberRef, memberUpdates);
    }
  } else if (carryFields) {
    // members が消えた後も残る台帳（スタンプ等）だけが移動した場合の受け皿
    await batch.set(newMemberRef, {
      ...memberUpdates,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  // ── subscribers（プッシュ購読）は移動しない ──
  // 旧端末の FCM トークン宛てに送り続けないため、旧購読は削除する。
  // 入場用QRの保存内容もこのドキュメントに載るため一緒に消える
  // （新端末では登録し直し＋QRの取り込み直しが必要）。
  // 進行状態（stampRound・ログインボーナス等）は上で引き取ってある。
  let oldTokens: string[] = [];
  if (oldSubSnap.exists) {
    oldTokens = subscriberTokens(oldSubSnap.data());
    await batch.delete(oldSubRef);
  }
  if (newSubSnap.exists && Object.keys(mergedFields).length > 0) {
    await batch.update(newSubRef, {
      ...mergedFields,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  // ── claims / redemptions（クーポンの取得・消込記録） ──
  // クーポン単位で突き合わせる。どちらかで消込済みなら消込済みが勝ち、
  // 取得日時は古い方を残す。消込記録は勝った側のものを残す。
  const oldClaims = new Map<string, DocSnap>();
  oldClaimsSnap.docs.forEach((doc) => {
    const couponId = doc.data().couponId;
    if (typeof couponId === 'string' && couponId) oldClaims.set(couponId, doc);
  });
  const newClaims = new Map<string, DocSnap>();
  newClaimsSnap.docs.forEach((doc) => {
    const couponId = doc.data().couponId;
    if (typeof couponId === 'string' && couponId) newClaims.set(couponId, doc);
  });
  const oldRedemptions = new Map<string, DocSnap>();
  oldRedemptionsSnap.docs.forEach((doc) => {
    const couponId = doc.data().couponId;
    if (typeof couponId === 'string' && couponId) oldRedemptions.set(couponId, doc);
  });
  const newRedemptions = new Map<string, DocSnap>();
  newRedemptionsSnap.docs.forEach((doc) => {
    const couponId = doc.data().couponId;
    if (typeof couponId === 'string' && couponId) newRedemptions.set(couponId, doc);
  });

  const couponIds = new Set<string>([
    ...oldClaims.keys(),
    ...oldRedemptions.keys(),
  ]);
  for (const couponId of couponIds) {
    const oldClaim = oldClaims.get(couponId);
    const newClaim = newClaims.get(couponId);
    const oldRedemption = oldRedemptions.get(couponId);
    const newRedemption = newRedemptions.get(couponId);
    const targetClaimId = claimIdFor(newKeys.memberId, couponId);
    const targetClaimRef = claimsRef.doc(targetClaimId);

    if (oldClaim) {
      const oldData = oldClaim.data() ?? {};
      const newData = newClaim?.exists ? (newClaim.data() ?? {}) : null;
      const redeemed =
        oldData.status === 'redeemed' ||
        newData?.status === 'redeemed' ||
        Boolean(oldRedemption) ||
        Boolean(newRedemption);
      const merged: Record<string, unknown> = {
        ...(newData ?? oldData),
        memberId: newKeys.memberId,
        couponId,
        status: redeemed ? 'redeemed' : 'claimed',
      };
      // 取得日時は古い方を残す
      const oldClaimed = toMillisValue(oldData.claimedAt);
      const newClaimed = toMillisValue(newData?.claimedAt);
      if (oldClaimed > 0 && (newClaimed === 0 || oldClaimed < newClaimed)) {
        merged.claimedAt = oldData.claimedAt;
      }
      if (redeemed) {
        // 消込の情報は「消込済みの側」から取る（新側が未消込なら旧側）
        const source =
          newData?.status === 'redeemed'
            ? newData
            : oldData.status === 'redeemed'
              ? oldData
              : null;
        if (source) {
          if (source.redeemedAt !== undefined) merged.redeemedAt = source.redeemedAt;
          if (source.redeemedBy !== undefined) merged.redeemedBy = source.redeemedBy;
        }
      }
      await batch.set(targetClaimRef, merged);
      if (oldClaim.ref.id !== targetClaimId) await batch.delete(oldClaim.ref);
    }

    if (oldRedemption) {
      if (!newRedemption) {
        await batch.set(redemptionsRef.doc(targetClaimId), {
          ...(oldRedemption.data() ?? {}),
          claimId: targetClaimId,
          memberId: newKeys.memberId,
        });
      }
      // 両方にある場合は新側（受け皿）を残し、旧側は消す
      await batch.delete(oldRedemption.ref);
    }
  }

  // ── reviews（レビュー。参加店で突き合わせ、更新が新しい方を残す） ──
  // 主催者が付けた非表示（visible=false）は、どちらの端末のレビューでも
  // 引き継ぐ（引き継ぎで非表示を解除できないようにする）。
  const reviewExhibitorId = (doc: DocSnap, memberId: string): string => {
    const fromData = doc.data()?.exhibitorId;
    if (typeof fromData === 'string' && fromData) return fromData;
    return doc.id.startsWith(`${memberId}_`)
      ? doc.id.slice(memberId.length + 1)
      : '';
  };
  const newReviewsByExhibitor = new Map<string, DocSnap>();
  newReviewsSnap.docs.forEach((doc) => {
    const exhibitorId = reviewExhibitorId(doc, newKeys.memberId);
    if (exhibitorId) newReviewsByExhibitor.set(exhibitorId, doc);
  });
  for (const oldReview of oldReviewsSnap.docs) {
    const exhibitorId = reviewExhibitorId(oldReview, oldKeys.memberId);
    if (!exhibitorId) {
      await batch.delete(oldReview.ref);
      continue;
    }
    const targetRef = reviewsRef.doc(reviewIdFor(newKeys.memberId, exhibitorId));
    const existing = newReviewsByExhibitor.get(exhibitorId);
    const oldData = oldReview.data() ?? {};
    if (!existing) {
      await batch.set(targetRef, { ...oldData, memberId: newKeys.memberId });
    } else {
      const newData = existing.data() ?? {};
      const oldTime = toMillisValue(oldData.updatedAt) || toMillisValue(oldData.createdAt);
      const newTime = toMillisValue(newData.updatedAt) || toMillisValue(newData.createdAt);
      const winner = oldTime > newTime ? oldData : newData;
      const oldCreated = toMillisValue(oldData.createdAt);
      const newCreated = toMillisValue(newData.createdAt);
      const createdAt =
        oldCreated > 0 && (newCreated === 0 || oldCreated < newCreated)
          ? oldData.createdAt
          : newData.createdAt;
      await batch.set(targetRef, {
        ...winner,
        memberId: newKeys.memberId,
        visible: oldData.visible !== false && newData.visible !== false,
        ...(createdAt !== undefined ? { createdAt } : {}),
      });
    }
    await batch.delete(oldReview.ref);
  }

  // ── chatProfiles（チャットのアイコン。更新が新しい方を残す） ──
  if (oldChatSnap.exists) {
    const oldData = oldChatSnap.data() ?? {};
    const newData = newChatSnap.exists ? (newChatSnap.data() ?? {}) : null;
    if (
      !newData ||
      toMillisValue(oldData.updatedAt) > toMillisValue(newData.updatedAt)
    ) {
      await batch.set(newChatRef, { ...oldData });
    }
    await batch.delete(oldChatRef);
  }

  await batch.flush();

  // ── 問い合わせチャットのスレッド（memberId 付け替え） ──
  // スレッドIDはランダムで当事者は memberId 項目で引くため、付け替えで
  // そのまま引き継げる。両端末に同じ相手（pairType＋参加店）の開いた
  // スレッドがあれば、発言を新側へ寄せて旧側を消す（1本化）。
  // 発言の発言者は種別（member / organizer / exhibitor）で持つため
  // 付け替えは不要。
  const newOpenByPair = new Map<string, DocSnap>();
  newThreadsSnap.docs.forEach((doc) => {
    const data = doc.data() ?? {};
    if (data.status === 'open') {
      newOpenByPair.set(
        `${String(data.pairType ?? '')}:${String(data.exhibitorId ?? '')}`,
        doc,
      );
    }
  });
  for (const oldThread of oldThreadsSnap.docs) {
    const oldData = oldThread.data() ?? {};
    const pairKey = `${String(oldData.pairType ?? '')}:${String(oldData.exhibitorId ?? '')}`;
    const existing =
      oldData.status === 'open' ? newOpenByPair.get(pairKey) : undefined;
    if (!existing) {
      await oldThread.ref.update({
        memberId: newKeys.memberId,
        updatedAt: FieldValue.serverTimestamp(),
      });
      continue;
    }
    // 発言を新側スレッドへ写してから旧側を消す
    const oldMessagesSnap = await oldThread.ref
      .collection(CHAT_MESSAGES_SUBCOLLECTION)
      .get();
    const newMessagesSnap = await existing.ref
      .collection(CHAT_MESSAGES_SUBCOLLECTION)
      .get();
    const newMessageIds = new Set(newMessagesSnap.docs.map((d) => d.id));
    const mergeBatch = new BatchWriter();
    for (const messageDoc of oldMessagesSnap.docs) {
      if (!newMessageIds.has(messageDoc.id)) {
        await mergeBatch.set(
          existing.ref.collection(CHAT_MESSAGES_SUBCOLLECTION).doc(messageDoc.id),
          messageDoc.data() ?? {},
        );
      }
      await mergeBatch.delete(messageDoc.ref);
    }
    const newData = existing.data() ?? {};
    const oldLast = toMillisValue(oldData.lastMessageAt);
    const newLast = toMillisValue(newData.lastMessageAt);
    await mergeBatch.update(existing.ref, {
      unreadForMember:
        (Number(newData.unreadForMember) || 0) +
        (Number(oldData.unreadForMember) || 0),
      ...(oldLast > newLast
        ? {
            lastMessageText: oldData.lastMessageText ?? '',
            lastSender: oldData.lastSender ?? '',
            lastMessageAt: oldData.lastMessageAt ?? null,
          }
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await mergeBatch.delete(oldThread.ref);
    await mergeBatch.flush();
  }

  // ── ガチャ（抽選記録＋当選クーポン） ──
  // 移動の規則は lib/event-gacha.ts の carryOverGacha（S8 で用意済み）に
  // 任せる。無料クーポンの統合より後に呼ぶ（ガチャ分は上の統合で
  // 触っていないため、ここで抽選記録と対応づけて移る）。
  await carryOverGacha(db, {
    eventId,
    oldMemberId: oldKeys.memberId,
    newMemberId: newKeys.memberId,
  });

  return { hadData, oldTokens };
}

/** 友達設定・友達関係・参加者同士チャット・保持控えを移す（ラリー横断） */
async function transferMemberSocialData(
  oldMemberId: string,
  newMemberId: string,
): Promise<void> {
  const batch = new BatchWriter();

  // ── 友達設定（申請受付・QRコード。更新が新しい方を残す） ──
  const oldSettingsRef = db
    .collection(MEMBER_FRIEND_SETTINGS_COLLECTION)
    .doc(oldMemberId);
  const newSettingsRef = db
    .collection(MEMBER_FRIEND_SETTINGS_COLLECTION)
    .doc(newMemberId);
  const [oldSettingsSnap, newSettingsSnap] = await Promise.all([
    oldSettingsRef.get(),
    newSettingsRef.get(),
  ]);
  if (oldSettingsSnap.exists) {
    const oldData = oldSettingsSnap.data() ?? {};
    const newData = newSettingsSnap.exists
      ? (newSettingsSnap.data() ?? {})
      : null;
    if (
      !newData ||
      toMillisValue(oldData.updatedAt) > toMillisValue(newData.updatedAt)
    ) {
      await batch.set(newSettingsRef, { ...oldData });
    }
    await batch.delete(oldSettingsRef);
  }

  // ── 友達関係（ペアのドキュメントIDを作り直す） ──
  const friendshipsSnap = await db
    .collection(MEMBER_FRIENDSHIPS_COLLECTION)
    .where('memberIds', 'array-contains', oldMemberId)
    .get();
  for (const doc of friendshipsSnap.docs) {
    const data = doc.data() ?? {};
    const memberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
    const other = memberIds.find(
      (id: unknown) => typeof id === 'string' && id !== oldMemberId,
    ) as string | undefined;
    if (!other || other === newMemberId) {
      // 相手が引けない壊れた記録、または自分の新端末との関係は消す
      await batch.delete(doc.ref);
      continue;
    }
    const targetRef = db
      .collection(MEMBER_FRIENDSHIPS_COLLECTION)
      .doc(memberFriendshipId(newMemberId, other));
    const targetSnap = await targetRef.get();
    const merged = mergeFriendshipRecords(
      data,
      targetSnap.exists ? (targetSnap.data() ?? {}) : null,
      oldMemberId,
      newMemberId,
      other,
    );
    await batch.set(targetRef, {
      ...merged,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await batch.delete(doc.ref);
  }

  // ── 参加者同士チャット（スレッド＋発言をペアごと移す） ──
  const threadsSnap = await db
    .collection(MEMBER_CHAT_THREADS_COLLECTION)
    .where('memberIds', 'array-contains', oldMemberId)
    .get();
  for (const doc of threadsSnap.docs) {
    const data = doc.data() ?? {};
    const memberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
    const other = memberIds.find(
      (id: unknown) => typeof id === 'string' && id !== oldMemberId,
    ) as string | undefined;
    const oldMessagesSnap = await doc.ref
      .collection(MEMBER_CHAT_MESSAGES_SUBCOLLECTION)
      .get();
    if (!other || other === newMemberId) {
      for (const messageDoc of oldMessagesSnap.docs) {
        await batch.delete(messageDoc.ref);
      }
      await batch.delete(doc.ref);
      continue;
    }
    const targetRef = db
      .collection(MEMBER_CHAT_THREADS_COLLECTION)
      .doc(memberPairThreadId(newMemberId, other));
    const targetSnap = await targetRef.get();
    const targetMessagesSnap = targetSnap.exists
      ? await targetRef.collection(MEMBER_CHAT_MESSAGES_SUBCOLLECTION).get()
      : null;
    const { thread, messages } = mergeMemberThreadRecords(
      data,
      oldMessagesSnap.docs.map((d) => ({ id: d.id, data: d.data() ?? {} })),
      targetSnap.exists ? (targetSnap.data() ?? {}) : null,
      (targetMessagesSnap?.docs ?? []).map((d) => ({
        id: d.id,
        data: d.data() ?? {},
      })),
      oldMemberId,
      newMemberId,
      other,
    );
    await batch.set(targetRef, thread);
    for (const message of messages) {
      await batch.set(
        targetRef.collection(MEMBER_CHAT_MESSAGES_SUBCOLLECTION).doc(message.id),
        message.data,
      );
    }
    for (const messageDoc of oldMessagesSnap.docs) {
      await batch.delete(messageDoc.ref);
    }
    await batch.delete(doc.ref);
  }

  // ── 終了時に保持した問い合わせチャットの控え（memberId 付け替え） ──
  const portalThreadsSnap = await db
    .collection(PORTAL_CHAT_THREADS_COLLECTION)
    .where('memberId', '==', oldMemberId)
    .get();
  for (const doc of portalThreadsSnap.docs) {
    await batch.update(doc.ref, { memberId: newMemberId });
  }

  await batch.flush();
}

/** ポータルの参加先・プロフィールを旧 memberId から新 memberId へ移す */
async function transferPortalData(
  oldMemberId: string,
  newMemberId: string,
  eventIds: string[],
): Promise<void> {
  const batch = db.batch();

  const oldMembersRef = db.collection(PORTAL_MEMBERS_COLLECTION).doc(oldMemberId);
  const oldMembersSnap = await oldMembersRef.get();
  if (oldMembersSnap.exists) {
    if (eventIds.length > 0) {
      batch.set(
        db.collection(PORTAL_MEMBERS_COLLECTION).doc(newMemberId),
        {
          eventIds: FieldValue.arrayUnion(...eventIds),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    batch.delete(oldMembersRef);
  }

  // プロフィールは updatedAt が新しい方を残す（初詣・町おこし・本家と同じ）
  const oldProfileRef = db.collection(PORTAL_PROFILES_COLLECTION).doc(oldMemberId);
  const newProfileRef = db.collection(PORTAL_PROFILES_COLLECTION).doc(newMemberId);
  const [oldProfileSnap, newProfileSnap] = await Promise.all([
    oldProfileRef.get(),
    newProfileRef.get(),
  ]);
  if (oldProfileSnap.exists) {
    if (!newProfileSnap.exists) {
      batch.set(newProfileRef, oldProfileSnap.data()!);
    } else if (
      toMillisValue(oldProfileSnap.data()?.updatedAt) >
      toMillisValue(newProfileSnap.data()?.updatedAt)
    ) {
      batch.set(newProfileRef, oldProfileSnap.data()!);
    }
    batch.delete(oldProfileRef);
  }

  await batch.commit();

  // 旧 memberId のタイルを共通ポータルから消す（補助処理。失敗しても
  // 引き継ぎは成立させる。新側のタイルは再登録時の同期で作り直される。
  // 送信済みの控えは購読者ドキュメント上の項目で、旧購読の削除と
  // 一緒に消えている）
  for (const eventId of eventIds) {
    try {
      await removeUnifiedPortalTile(oldMemberId, eventId);
    } catch (error) {
      console.warn('[authenticator] 共通ポータルの旧タイル削除をスキップ:', error);
    }
  }
}

/** 旧端末のトークンを言語別トピックから外す（ベストエフォート） */
async function unsubscribeOldTokens(
  eventId: string,
  tokens: string[],
): Promise<void> {
  if (tokens.length === 0) return;
  for (const locale of SUPPORTED_LOCALES) {
    try {
      await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
    } catch (error) {
      console.warn('[authenticator] 旧トークンのトピック解除をスキップ:', error);
    }
  }
}

/**
 * 旧端末の本人データを新端末へ「移動」する（コピーではない）。
 * 移動の内訳はファイル冒頭のコメント参照。旧 memberId 側のドキュメントは
 * 全て削除され、旧端末は旧データを二度と引けなくなる。
 */
export async function transferMemberData(
  oldKeys: MemberKeys,
  newKeys: MemberKeys,
): Promise<{ transferredEventIds: string[] }> {
  if (oldKeys.memberId === newKeys.memberId) {
    return { transferredEventIds: [] };
  }
  const eventIds = await discoverTransferEventIds(oldKeys.memberId);
  const transferredEventIds: string[] = [];
  const oldTokens: Array<{ eventId: string; tokens: string[] }> = [];

  for (const eventId of eventIds) {
    const { hadData, oldTokens: eventOldTokens } =
      await transferEventMemberData(eventId, oldKeys, newKeys);
    if (hadData) transferredEventIds.push(eventId);
    if (eventOldTokens.length > 0) {
      oldTokens.push({ eventId, tokens: eventOldTokens });
    }
  }

  await transferMemberSocialData(oldKeys.memberId, newKeys.memberId);
  await transferPortalData(oldKeys.memberId, newKeys.memberId, eventIds);

  // ポータル引き継ぎの別名も新しい memberId へ付け替える
  await repointMemberAliases(oldKeys.memberId, newKeys.memberId);

  // 旧トークンのトピック解除は補助処理（失敗しても引き継ぎは成立させる）
  for (const { eventId, tokens } of oldTokens) {
    await unsubscribeOldTokens(eventId, tokens);
  }

  return { transferredEventIds };
}

export { formatRecoveryId, normalizeRecoveryId };
