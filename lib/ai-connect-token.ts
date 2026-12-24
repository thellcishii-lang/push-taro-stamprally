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
// - 発行画面に出すのは連携URLだけで、接続メッセージやキーは
//   表示しない。連携URLを開いた応答の本文は元の接続メッセージ
//   そのもので、そこに入るキーは発行したキーそのものにする
//   （消費でキーを差し替えない）。そのため発行時に、キー平文を
//   「トークン平文から導いた鍵」で暗号化した暗号文だけを
//   トークンのドキュメントに置く。消費時は提示されたトークンで
//   復号し、発行したキーと同じキーをそのまま返す。平文は保存
//   されず、ドキュメントだけが漏れても（IDはトークンのハッシュ）
//   復号できない。消費したら暗号文は消す。
// - 暗号文を持たない旧トークン（暗号化保存の前に発行された分）は、
//   従来どおり消費時にキーを新しい平文へ差し替えて返す
//   （24時間で自然に無くなる）。
// - 参加店・協賛の区別（exhibitorKind）もトークンに持たせ、
//   接続メッセージの文面（お店／広告）を消費時に決められるように
//   する。区別を持たない旧トークンは、参加店レコードから引く。
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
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

/** 参加店・協賛の区別（接続メッセージの文面用）。 */
export type AiConnectExhibitorKind = 'shop' | 'advertiser';

export interface IssuedAiConnectToken {
  /** 平文トークン（連携URLに入れて一度だけ表示する。保存はしない） */
  token: string;
  expiresAt: string;
}

export interface ConsumedAiConnectToken {
  kind: AiConnectTokenKind;
  eventId: string;
  exhibitorId: string | null;
  /** 参加店・協賛の区別（主催者の場合は null）。 */
  exhibitorKind: AiConnectExhibitorKind | null;
  keyId: string;
  /**
   * キー平文（この応答で渡す）。発行したキーと同一（旧トークンの
   * 場合だけ、消費時に差し替えた新しいキー）。
   */
  key: string;
}

/** トークンの保存用ハッシュ（純粋関数）。ドキュメントIDに使う。 */
export function aiConnectTokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** トークン平文から、キー暗号化用の鍵を導く（トークンは32バイト乱数）。 */
function keyEncryptionKey(token: string): Buffer {
  return createHash('sha256')
    .update(`push-taro ai-connect v1:${token}`, 'utf8')
    .digest();
}

/**
 * キー平文をトークンで暗号化する（AES-256-GCM）。
 * 形式は base64url(iv | 認証タグ | 暗号文)。平文は保存しない。
 */
function encryptKeyForToken(token: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyEncryptionKey(token), iv);
  const ciphertext = Buffer.concat([
    cipher.update(key, 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    'base64url',
  );
}

/** encryptKeyForToken の復号。改ざん・別トークンでは null。 */
function decryptKeyForToken(token: string, stored: string): string | null {
  try {
    const raw = Buffer.from(stored, 'base64url');
    if (raw.length <= 12 + 16) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keyEncryptionKey(token),
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(12, 12 + 16));
    const key = Buffer.concat([
      decipher.update(raw.subarray(12 + 16)),
      decipher.final(),
    ]).toString('utf8');
    return key || null;
  } catch {
    return null;
  }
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
 * 紐づくキー・期限と、トークンで暗号化したキー暗号文だけを保存する
 * （input.key は発行直後のキー平文。平文そのものは保存しない）。
 */
export async function issueAiConnectToken(
  db: Firestore,
  input: {
    eventId: string;
    kind: AiConnectTokenKind;
    keyId: string;
    /** 発行直後のキー平文（連携URLを開いた応答で返すものと同一） */
    key: string;
    exhibitorId?: string | null;
    exhibitorKind?: AiConnectExhibitorKind | null;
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
      exhibitorKind: input.exhibitorKind ?? null,
      keyCiphertext: encryptKeyForToken(token, input.key),
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
      consumedAt: null,
    });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * ワンタイムトークンを消費する。未消費・期限内・紐づくキーが有効な
 * ときだけ、消費済みにしてキー平文を返す。返すキーは発行した
 * キーと同一で、消費後もそのまま使える（暗号文を持たない
 * 旧トークンだけ、従来どおりキーを差し替えて新しい平文を返す）。
 * それ以外（存在しない・消費済み・期限切れ・キー失効・復号失敗）は
 * 理由を区別せず null（呼び出し側は同じ 404 に倒す）。
 */
export async function consumeAiConnectToken(
  db: Firestore,
  presented: string | null | undefined,
  now: Date = new Date(),
): Promise<ConsumedAiConnectToken | null> {
  const token = typeof presented === 'string' ? presented.trim() : '';
  if (!token || token.length > 200 || /\s/.test(token)) return null;

  // 旧トークン用の差し替え先キー素材とハッシュはトランザクションの
  // 外で用意する（scrypt は重いのでトランザクション内では計算しない。
  // 無効なトークンでも同じだけ時間をかけて、存在の有無を時間差で
  // 漏らさない）。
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

    // 参加店・協賛の区別（接続メッセージの文面用）。トークンに
    // 持たせた値を正とし、持たない旧トークンは参加店レコードから
    // 引く（引けなければ参加店として扱う）。
    let exhibitorKind: AiConnectExhibitorKind | null = null;
    if (kind === 'exhibitor') {
      if (data.exhibitorKind === 'shop' || data.exhibitorKind === 'advertiser') {
        exhibitorKind = data.exhibitorKind;
      } else {
        const exhibitorSnap = await transaction.get(
          db
            .collection('events')
            .doc(eventId)
            .collection('exhibitors')
            .doc(exhibitorId as string),
        );
        exhibitorKind =
          exhibitorSnap.exists &&
          (exhibitorSnap.data() ?? {}).kind === 'advertiser'
            ? 'advertiser'
            : 'shop';
      }
    }

    const storedCiphertext =
      typeof data.keyCiphertext === 'string' && data.keyCiphertext
        ? data.keyCiphertext
        : null;
    if (storedCiphertext) {
      // 発行したキーと同じキーを返す。キー自体は差し替えないので、
      // 消費後もそのまま使える。
      const key = decryptKeyForToken(token, storedCiphertext);
      if (!key) return null;
      transaction.update(tokenRef, {
        consumedAt: now,
        keyCiphertext: null,
      });
      return { kind, eventId, exhibitorId, exhibitorKind, keyId, key };
    }

    // 旧トークン（暗号文なし）: 従来どおり
    // キーを差し替えて、その応答でだけ新しい平文を渡す。
    transaction.update(tokenRef, { consumedAt: now });
    transaction.update(keyRef, {
      keyHash: rotatedHash,
      keyLookupHash: rotatedLookupHash,
    });
    return { kind, eventId, exhibitorId, exhibitorKind, keyId, key: rotated.key };
  });
}
