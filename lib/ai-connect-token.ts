// lib/ai-connect-token.ts
// AI連携URL（/ai-connect/{token}）のワンタイムトークン基盤。
//
// 仕様（2026-12-24 石井さん）:
// - 連携URLは1度だけ開ける。最初に開いたAIだけが、説明・ベースURL・
//   キーの全部をその1回の取得で読める。2回目・期限切れは、理由を
//   区別しない 404（app/ai-connect/[key]/route.ts）で何も出さない。
// - 有効期限は発行から24時間。
// - トークンはキー本体とは別のランダム値で、保存はハッシュのみ
//   （ドキュメントID = SHA-256 ハッシュ。平文トークンもキー平文も
//   保存しない）。キー（主催者 aiEditKeys / 参加店・協賛
//   exhibitorAiKeys）に紐づき、キーが失効していれば開けない。
// - 消費はトランザクションで原子的に行う（同時アクセスでも1回だけ）。
//   消費時にキーを新しい平文へ差し替える（キーの平文を保存せずに
//   その1回の応答でだけ渡すため。発行直後のキー平文は誰にも渡らず、
//   連携URLを開いたAIだけが使えるキーを受け取る）。
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { hashQueueKey } from './event-social';
import {
  EVENT_AI_EDIT_KEYS_COLLECTION,
  aiEditKeyLookupHash,
  generateAiEditKeyMaterial,
  isAiEditKeyExpired,
} from './event-ai-edit';
import { EVENT_EXHIBITOR_AI_KEYS_COLLECTION } from './exhibitor-ai-key';

export const AI_CONNECT_TOKENS_COLLECTION = 'aiConnectTokens';

/** 連携URLの有効期限（発行から24時間）。 */
export const AI_CONNECT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export type AiConnectTokenKind = 'organizer' | 'exhibitor';

export interface IssuedAiConnectToken {
  /** 平文トークン（連携URLに入れて一度だけ表示する。保存はしない） */
  token: string;
  expiresAt: string;
}

export interface ConsumedAiConnectToken {
  kind: AiConnectTokenKind;
  eventId: string;
  exhibitorId: string | null;
  keyId: string;
  /** 消費時に差し替えた新しいキー平文（この応答でだけ渡す） */
  key: string;
}

/** トークンの保存用ハッシュ（純粋関数）。ドキュメントIDに使う。 */
export function aiConnectTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date =
    typeof (value as { toDate?: unknown }).toDate === 'function'
      ? (value as { toDate: () => Date }).toDate()
      : value instanceof Date
        ? value
        : typeof value === 'string'
          ? new Date(value)
          : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/**
 * ワンタイムトークンを発行する。戻り値の token（平文）は連携URLに
 * 入れて一度だけ表示する前提。ドキュメントにはハッシュ（ID）・
 * 紐づくキー・期限だけを保存する。
 */
export async function issueAiConnectToken(
  db: Firestore,
  input: {
    eventId: string;
    kind: AiConnectTokenKind;
    keyId: string;
    exhibitorId?: string | null;
  },
  now: Date = new Date(),
): Promise<IssuedAiConnectToken> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + AI_CONNECT_TOKEN_TTL_MS);
  await db
    .collection(AI_CONNECT_TOKENS_COLLECTION)
    .doc(aiConnectTokenHash(token))
    .set({
      eventId: input.eventId,
      kind: input.kind,
      keyId: input.keyId,
      exhibitorId: input.exhibitorId ?? null,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
      consumedAt: null,
    });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * ワンタイムトークンを消費する。未消費・期限内・紐づくキーが有効な
 * ときだけ、消費済みにしてキーを新しい平文へ差し替え、その平文を
 * 返す。それ以外（存在しない・消費済み・期限切れ・キー失効）は
 * 理由を区別せず null（呼び出し側は同じ 404 に倒す）。
 */
export async function consumeAiConnectToken(
  db: Firestore,
  presented: string | null | undefined,
  now: Date = new Date(),
): Promise<ConsumedAiConnectToken | null> {
  const token = typeof presented === 'string' ? presented.trim() : '';
  if (!token || token.length > 200 || /\s/.test(token)) return null;

  // 差し替え先のキー素材とハッシュはトランザクションの外で用意する
  // （scrypt は重いのでトランザクション内では計算しない。無効な
  // トークンでも同じだけ時間をかけて、存在の有無を時間差で漏らさない）。
  const rotated = generateAiEditKeyMaterial();
  const rotatedHash = await hashQueueKey(rotated.key);
  const rotatedLookupHash = aiEditKeyLookupHash(rotated.key);

  const tokenRef = db
    .collection(AI_CONNECT_TOKENS_COLLECTION)
    .doc(aiConnectTokenHash(token));

  return db.runTransaction(async (transaction) => {
    const tokenSnap = await transaction.get(tokenRef);
    if (!tokenSnap.exists) return null;
    const data = tokenSnap.data() ?? {};
    if (data.consumedAt) return null;
    const expiresAt = toDate(data.expiresAt);
    if (!expiresAt || expiresAt.getTime() <= now.getTime()) return null;

    const eventId = typeof data.eventId === 'string' ? data.eventId : '';
    const keyId = typeof data.keyId === 'string' ? data.keyId : '';
    const kind: AiConnectTokenKind | null =
      data.kind === 'organizer' || data.kind === 'exhibitor'
        ? data.kind
        : null;
    if (!eventId || !keyId || !kind) return null;
    const exhibitorId =
      typeof data.exhibitorId === 'string' && data.exhibitorId
        ? data.exhibitorId
        : null;
    if (kind === 'exhibitor' && !exhibitorId) return null;

    const keyRef = db
      .collection('events')
      .doc(eventId)
      .collection(
        kind === 'organizer'
          ? EVENT_AI_EDIT_KEYS_COLLECTION
          : EVENT_EXHIBITOR_AI_KEYS_COLLECTION,
      )
      .doc(keyId);
    const keySnap = await transaction.get(keyRef);
    if (!keySnap.exists) return null;
    const keyData = keySnap.data() ?? {};
    if (keyData.revokedAt || isAiEditKeyExpired(keyData, now)) return null;
    if (
      kind === 'exhibitor' &&
      keyData.exhibitorId !== exhibitorId
    ) {
      return null;
    }

    transaction.update(tokenRef, { consumedAt: now });
    transaction.update(keyRef, {
      keyHash: rotatedHash,
      keyLookupHash: rotatedLookupHash,
    });
    return { kind, eventId, exhibitorId, keyId, key: rotated.key };
  });
}
