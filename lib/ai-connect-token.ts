// lib/ai-connect-token.ts
// AI連携URL（/ai-connect/{token}）のトークン基盤（DX-taro と同じ入口。
// 町おこし #100〜#102 の移植）。
//
// 仕様（2026-12-24 石井さん「他のにも同じように入れよう」。町おこしで
// Dola 接続確認済みの形）:
// - 連携URL自体が API ベースURL。続きにパス（/setup-status 等）を
//   付けて叩く形で、認証ヘッダーは不要（URL自体が鍵。サーバー側で
//   キーを復号して内部APIへ中継する。
//   app/ai-connect/[key]/[...path]/route.ts）。
// - ページ本文は最初に開いてから30分以内なら何度でも開ける。30分を
//   過ぎると本文（キー入り）は表示されなくなるが、ベースURLでの接続は
//   キーが失効するまで使える。発行から24時間以内に一度も開かれなければ
//   期限切れ（理由を区別しない同じ404）。
// - トークンはキー本体とは別のランダム値で、ドットの無い base64url
//   1文字列（32バイト乱数）。保存はハッシュのみ（ドキュメントID =
//   SHA-256 ハッシュ。平文トークンもキー平文も保存しない）。キー
//   （主催者 aiEditKeys / 参加店・協賛 exhibitorAiKeys）に紐づき、
//   キーが失効していれば開けない（失効時に暗号文も消す）。
// - 返すキーは発行したキーそのもの（開くたびに差し替えない）。
//   そのため発行時に、キー平文を「トークン平文から導いた鍵」で
//   暗号化した暗号文だけをトークンのドキュメントに置く（#60）。
//   開くときは提示されたトークンで復号し、発行したキーと同じキーを
//   そのまま返す。平文は保存されず、ドキュメントだけが漏れても
//   （IDはトークンのハッシュ）復号できない。暗号文は本文表示猶予を
//   過ぎても消さない（ベースURL中継で失効まで使うため）。
// - 暗号文を持たない旧トークン（暗号化保存の前に発行された分）は、
//   最初に開いたときに1回だけキーを新しい平文へ差し替え、その
//   新しいキーをトークンで暗号化して保存する。以後は同じキーを
//   返し続けるので、ベースURLはそのまま使える。
// - 最初に開いた時刻（openedAt）はトランザクションで1回だけ記録する
//   （30分の本文表示猶予の起点）。旧仕様で消費済み（consumedAt あり・
//   暗号文なし）のトークンは開けない（従来どおり）。
// - 参加店・協賛の区別（exhibitorKind）もトークンに持たせ、
//   接続メッセージの文面（お店／広告）を開くときに決められるように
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

/** ページ本文を表示する猶予（最初に開いてから30分）。 */
export const AI_CONNECT_PAGE_WINDOW_MS = 30 * 60 * 1000;

export type AiConnectTokenKind = 'organizer' | 'exhibitor';

/** 参加店・協賛の区別（接続メッセージの文面用）。 */
export type AiConnectExhibitorKind = 'shop' | 'advertiser';

export interface IssuedAiConnectToken {
  /** 平文トークン（連携URLに入れて一度だけ表示する。保存はしない） */
  token: string;
  expiresAt: string;
}

export interface OpenedAiConnectToken {
  kind: AiConnectTokenKind;
  eventId: string;
  exhibitorId: string | null;
  /** 参加店・協賛の区別（主催者の場合は null）。 */
  exhibitorKind: AiConnectExhibitorKind | null;
  keyId: string;
  /**
   * キー平文。発行したキーと同一（暗号文を持たない旧トークンの
   * 最初の1回だけ、差し替えた新しいキー）。本文表示猶予内の応答と
   * 内部中継でのみ使う。
   */
  key: string;
  /** 最初に開いた時刻（30分の本文表示猶予の起点）。 */
  openedAt: Date;
  /** ページ本文（キー入り）を表示してよい期間内か。 */
  bodyVisible: boolean;
}

/** 旧名の互換エイリアス。 */
export type ConsumedAiConnectToken = OpenedAiConnectToken;

/**
 * トークンの形（ドットの無い base64url 1文字列）かどうか（純粋関数）。
 * 形から外れるものは照合せず null（理由を区別しない404に倒す）。
 */
export function parseAiConnectToken(
  raw: string | null | undefined,
): string | null {
  const token = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return token;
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
 * 連携トークンを発行する。戻り値の token（平文）は連携URLに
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
      openedAt: null,
      // 旧仕様（1回限り）の残置項目。新規発行では常に null。
      consumedAt: null,
    });
  return { token, expiresAt: expiresAt.toISOString() };
}

/**
 * 連携URLのトークンを開く（ページ表示・API中継の共通入口）。
 * 最初に開いた時刻はトランザクションで1回だけ記録し、本文表示
 * 猶予（最初に開いてから30分）の判定に使う。猶予を過ぎても
 * ベースURLでの接続はキーが失効するまで使えるため、暗号文は消さない。
 * 未開封のまま24時間経過・失効済み・旧仕様で消費済み・存在しない
 * ものは、理由を区別せず null（呼び出し側は同じ 404 に倒す）。
 * 返すキーは発行したキーと同一（暗号文を持たない旧トークンの
 * 最初の1回だけキーを差し替え、暗号化して保存する）。
 */
export async function openAiConnectToken(
  db: Firestore,
  presented: string | null | undefined,
  now: Date = new Date(),
): Promise<OpenedAiConnectToken | null> {
  const token = parseAiConnectToken(presented);
  if (!token) return null;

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
    // 旧仕様（1回限り）で消費済みのトークンは開けない。
    if (data.consumedAt) return null;
    const openedAt = toDate(data.openedAt);
    if (!openedAt) {
      const expiresAt = toDate(data.expiresAt);
      if (!expiresAt || expiresAt.getTime() <= now.getTime()) return null;
    }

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

    const effectiveOpenedAt = openedAt ?? now;
    const base = {
      kind,
      eventId,
      exhibitorId,
      exhibitorKind,
      keyId,
      openedAt: effectiveOpenedAt,
      bodyVisible:
        now.getTime() - effectiveOpenedAt.getTime() <
        AI_CONNECT_PAGE_WINDOW_MS,
    };

    const storedCiphertext =
      typeof data.keyCiphertext === 'string' && data.keyCiphertext
        ? data.keyCiphertext
        : null;
    if (storedCiphertext) {
      // 発行したキーと同じキーを返す。キー自体は差し替えないので、
      // 何度開いても・ベースURLで叩いてもそのまま使える。
      const key = decryptKeyForToken(token, storedCiphertext);
      if (!key) return null;
      if (!openedAt) {
        transaction.update(tokenRef, { openedAt: now });
      }
      return { ...base, key };
    }

    // 旧トークン（暗号文なし）: 最初に開いたときに1回だけ
    // キーを差し替え、新しいキーを暗号化して保存する。以後は
    // 同じキーを返し続ける（ベースURLがそのまま使える）。
    if (openedAt) return null;
    transaction.update(tokenRef, {
      openedAt: now,
      keyCiphertext: encryptKeyForToken(token, rotated.key),
    });
    transaction.update(keyRef, {
      keyHash: rotatedHash,
      keyLookupHash: rotatedLookupHash,
    });
    return { ...base, key: rotated.key };
  });
}

/** 旧名の互換エイリアス（消費はしない）。 */
export const consumeAiConnectToken = openAiConnectToken;

/**
 * キー失効時に、そのキーに紐づく連携トークンの暗号文を消して
 * ベースURLでの接続も止める（町おこしと同じく失効で即停止）。
 * 開くときの失効チェックでも止まるが、暗号文自体も残さない。
 */
export async function invalidateAiConnectTokensForKey(
  db: Firestore,
  input: { eventId: string; kind: AiConnectTokenKind; keyId: string },
): Promise<void> {
  const snap = await db
    .collection(AI_CONNECT_TOKENS_COLLECTION)
    .where('keyId', '==', input.keyId)
    .get();
  await Promise.all(
    snap.docs
      .filter((doc) => {
        const data = doc.data() ?? {};
        return data.eventId === input.eventId && data.kind === input.kind;
      })
      .map((doc) => doc.ref.update({ keyCiphertext: null })),
  );
}
