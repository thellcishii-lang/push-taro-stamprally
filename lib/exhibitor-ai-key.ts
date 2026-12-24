// lib/exhibitor-ai-key.ts
// Push-taro スタンプラリー の「参加店・協賛 自分専用AIキー」基盤。
// 初詣の lib/exhibitor-ai-key.ts の移植で、文言をスタンプラリー
// （主催者・参加店・協賛・プロジェクト）に合わせたもの。
//
// 仕様（2026-12-07 石井さん、初詣で確定した形）:
// - 参加店・協賛は、自分の画面（店舗専用ページ）から自分専用の
//   AI編集キーを発行し、自分の AI にキーと接続ガイドを渡す。AI は
//   HTTPS API（/api/ai/v1/me/...）にヘッダ X-AI-Key で接続する。
// - キーの権限は「その参加店・協賛自身のレコードだけ」に限定する。
//   キー自体が所属（プロジェクト・参加店）を保持し、API はキーから
//   特定した本人のレコードしか読み書きできない（他店のレコード・
//   プロジェクト設定・広告の承認には構造的に触れない）。
// - 主催者の AI編集キー（lib/event-ai-edit.ts）とは置き場所を分ける
//   （events/{eventId}/exhibitorAiKeys）。主催者キーで自分専用キーAPIは
//   通らず、自分専用キーで主催者APIも通らない。
// - キーの保存はハッシュのみ。ハッシュ化・照合・レート制限の純粋関数は
//   主催者キー（lib/event-ai-edit.ts）と SNS キューキー
//   （lib/event-social.ts）のものをそのまま使う。
// - AI が行った変更は主催者の aiEditLogs にも記録する（主催者が
//   管理画面で見られるようにするため。記録先は主催者キーと同じ台帳）。
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { hashQueueKey, verifyQueueKeyHash } from './event-social';
import {
  aiEditKeyLookupHash,
  evaluateAiEditQuota,
  generateAiEditKeyMaterial,
  isAiEditKeyExpired,
  readAiEditQuotaState,
  type AiEditKeyMaterial,
  type AiEditKeySummary,
  type ConsumeAiEditQuotaResult,
} from './event-ai-edit';

export const EVENT_EXHIBITOR_AI_KEYS_COLLECTION = 'exhibitorAiKeys';

export type ExhibitorAiKeySummary = AiEditKeySummary;
export type { AiEditKeyMaterial };

export interface ResolvedExhibitorAiKey {
  eventId: string;
  exhibitorId: string;
  keyId: string;
  label: string;
}

function keysRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITOR_AI_KEYS_COLLECTION);
}

function toIsoString(value: unknown): string | null {
  const timestamp = value as { toDate?: () => Date } | undefined;
  return timestamp?.toDate?.().toISOString() ?? null;
}

/**
 * 参加店・協賛の自分専用キーを発行する。戻り値の key（平文）は
 * この一度だけ表示する前提。ドキュメントにはハッシュだけを保存する。
 */
export async function issueExhibitorAiKey(
  db: Firestore,
  eventId: string,
  exhibitorId: string,
  label: string,
): Promise<AiEditKeyMaterial> {
  const material = generateAiEditKeyMaterial();
  const keyHash = await hashQueueKey(material.key);
  await keysRef(db, eventId).doc(material.keyId).set({
    exhibitorId,
    keyHash,
    // キー単体から所属（プロジェクト・参加店）を引くための検索用ハッシュ。
    keyLookupHash: aiEditKeyLookupHash(material.key),
    label,
    createdAt: FieldValue.serverTimestamp(),
    lastUsedAt: null,
    revokedAt: null,
  });
  return material;
}

function mapKeySummary(
  id: string,
  data: FirebaseFirestore.DocumentData,
): AiEditKeySummary {
  const revokedAt = toIsoString(data.revokedAt);
  return {
    id,
    label: typeof data.label === 'string' ? data.label : '',
    createdAt: toIsoString(data.createdAt),
    lastUsedAt: toIsoString(data.lastUsedAt),
    revokedAt,
    revoked: revokedAt !== null,
  };
}

/** 自分の発行済みキーのメタ情報一覧（平文・ハッシュは出さない、新しい順）。 */
export async function listExhibitorAiKeys(
  db: Firestore,
  eventId: string,
  exhibitorId: string,
): Promise<AiEditKeySummary[]> {
  const snap = await keysRef(db, eventId)
    .where('exhibitorId', '==', exhibitorId)
    .get();
  return snap.docs
    .map((doc) => mapKeySummary(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/**
 * 自分のキーを失効させる。他店のキー・存在しないキーは false
 * （キーに記録された exhibitorId が本人のものか必ず確認する）。
 */
export async function revokeExhibitorAiKey(
  db: Firestore,
  eventId: string,
  exhibitorId: string,
  keyId: string,
): Promise<boolean> {
  const ref = keysRef(db, eventId).doc(keyId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  if (snap.data()?.exhibitorId !== exhibitorId) return false;
  if (snap.data()?.revokedAt) return true;
  await ref.update({ revokedAt: FieldValue.serverTimestamp() });
  return true;
}

const DUMMY_EXHIBITOR_AI_KEY_HASH =
  'scrypt$16384$8$1$mmV4w7GCRl8JUvzfPkJDYw$jAhcM__gqKRn5yNkGFL4mVlGChUCkzzhadXAPOIzvpE';

/**
 * キー単体から所属（プロジェクト・参加店）を特定する（/api/ai/v1/me 用）。
 * 検索用ハッシュでコレクショングループ検索して候補を絞り、本照合は
 * scrypt で行う。失効済み・期限切れは候補から外す。検索用ハッシュを持たない
 * キーは引けない（再発行が必要）。
 */
export async function findExhibitorAiKey(
  db: Firestore,
  presented: string | null | undefined,
): Promise<ResolvedExhibitorAiKey | null> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return null;
  const snap = await db
    .collectionGroup(EVENT_EXHIBITOR_AI_KEYS_COLLECTION)
    .where('keyLookupHash', '==', aiEditKeyLookupHash(key))
    .get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return (
      !data.revokedAt &&
      !isAiEditKeyExpired(data) &&
      typeof data.keyHash === 'string' &&
      data.keyHash &&
      typeof data.exhibitorId === 'string' &&
      data.exhibitorId
    );
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_EXHIBITOR_AI_KEY_HASH);
    return null;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      const eventRef = doc.ref.parent.parent;
      if (!eventRef) continue;
      return {
        eventId: eventRef.id,
        exhibitorId: doc.data().exhibitorId as string,
        keyId: doc.id,
        label: typeof doc.data().label === 'string' ? doc.data().label : '',
      };
    }
  }
  return null;
}

/**
 * レート制限の消費（キー単位）。主催者キーと同じ上限・同じ判定を、
 * 自分専用キーのドキュメントに対して行う。
 */
export async function consumeExhibitorAiKeyQuota(
  db: Firestore,
  eventId: string,
  keyId: string,
  now: Date = new Date(),
): Promise<ConsumeAiEditQuotaResult> {
  const ref = keysRef(db, eventId).doc(keyId);
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return { allowed: false, retryAfterSeconds: 60 };
    const result = evaluateAiEditQuota(readAiEditQuotaState(snap.data()), now);
    if (!result.allowed) {
      return { allowed: false, retryAfterSeconds: result.retryAfterSeconds };
    }
    transaction.update(ref, {
      quotaMinuteKey: result.state.minuteKey,
      quotaMinuteCount: result.state.minuteCount,
      quotaDayKey: result.state.dayKey,
      quotaDayCount: result.state.dayCount,
      lastUsedAt: FieldValue.serverTimestamp(),
    });
    return { allowed: true };
  });
}
