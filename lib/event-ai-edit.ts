// lib/event-ai-edit.ts
// Push-taro スタンプラリー の「AI編集」基盤（events/{eventId} 配下）。
//
// 仕様は初詣の AI編集（2026-12-01 石井さん承認）と同じ設計:
// - 主催者は管理画面で「AI編集キー」を発行し、自分の AI にキーと
//   接続ガイドの URL を渡す。AI は HTTPS API（/api/ai/v1/...）に
//   ヘッダ X-AI-Key で接続し、管理画面の代わりに編集する。
// - キーの保存はハッシュのみ。方式は SNS 投稿キューキー
//   （lib/event-social.ts）と同一の scrypt 形式で、ハッシュ化・照合は
//   そちらの純粋関数をそのまま使う。
// - AI が行った変更はすべて aiEditLogs に記録し、管理画面で見られる。
// - キー単位のレート制限（1分60回・1日2,000回。初詣と同じ値）を
//   超えたら 429。カウンタはキーのドキュメントに持つ
//   （実用的な簡易実装）。
// - aiEditKeys / aiEditLogs はリセット・終了削除の対象外
//   （電話番号を含まない台帳。SNS キューキーと同じ扱い）。
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  hashQueueKey,
  verifyQueueKeyHash,
} from './event-social';
import type { SiteSettings } from './event-site';
import type { SiteSeo } from './event-site-seo';
import type { GachaPrize } from './event';

export const EVENT_AI_EDIT_KEYS_COLLECTION = 'aiEditKeys';
export const EVENT_AI_EDIT_LOGS_COLLECTION = 'aiEditLogs';

/** レート制限（キー単位）。初詣と同じ値。 */
export const AI_EDIT_RATE_LIMIT_PER_MINUTE = 60;
export const AI_EDIT_RATE_LIMIT_PER_DAY = 2000;

/** 編集履歴の表示上限（管理画面・新しい順）。 */
export const AI_EDIT_LOG_LIST_LIMIT = 50;

/** キーのラベルの最大文字数。 */
export const AI_EDIT_KEY_LABEL_MAX_LENGTH = 50;

// ─── 型 ───

export interface AiEditKeySummary {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

export interface AiEditKeyMaterial {
  keyId: string;
  key: string;
}

export interface AiEditLogEntry {
  id: string;
  keyId: string;
  keyLabel: string;
  action: string;
  target: string;
  summary: string;
  at: string | null;
}

// ─── 純粋関数: キー素材・ラベル検証 ───

/** 新しい AI編集キーの素材を生成する（純粋関数）。平文は一度だけ返す。 */
export function generateAiEditKeyMaterial(): AiEditKeyMaterial {
  return {
    keyId: `aikey_${randomBytes(9).toString('hex')}`,
    key: randomBytes(32).toString('base64url'),
  };
}

/**
 * キーの「検索用ハッシュ」（純粋関数）。キーだけから所属（プロジェクト・
 * 参加店）を特定する入口（/api/ai/v1/me）の検索キー。キー本体は
 * 256bit のランダム値なので、無塩の SHA-256 でも総当たりは現実的で
 * なく、検索用に使える。本照合は従来どおり scrypt（keyHash）が担い、
 * これはあくまで候補を絞るための索引（初詣の同名関数と同じ）。
 */
export function aiEditKeyLookupHash(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export type ParseAiEditKeyLabelResult =
  | { ok: true; label: string }
  | { ok: false; error: string };

/**
 * キー発行時のラベル検証（純粋関数）。
 * ラベルは主催者のメモ（例「自宅のClaude」）。未指定は「AI」に倒す。
 */
export function parseAiEditKeyLabel(raw: unknown): ParseAiEditKeyLabelResult {
  if (raw === undefined || raw === null) return { ok: true, label: 'AI' };
  if (typeof raw !== 'string') {
    return { ok: false, error: 'ラベルの形式が不正です' };
  }
  const label = raw.trim();
  if (!label) return { ok: true, label: 'AI' };
  if (label.length > AI_EDIT_KEY_LABEL_MAX_LENGTH) {
    return {
      ok: false,
      error: `ラベルは${AI_EDIT_KEY_LABEL_MAX_LENGTH}文字以内で入力してください`,
    };
  }
  return { ok: true, label };
}

// ─── 純粋関数: レート制限 ───

export interface AiEditQuotaState {
  /** 分ウィンドウのキー（epoch 分）。 */
  minuteKey: number;
  minuteCount: number;
  /** 日ウィンドウのキー（JST の 'YYYY-MM-DD'）。 */
  dayKey: string;
  dayCount: number;
}

export function emptyAiEditQuotaState(now: Date): AiEditQuotaState {
  return {
    minuteKey: Math.floor(now.getTime() / 60000),
    minuteCount: 0,
    dayKey: jstDayKey(now),
    dayCount: 0,
  };
}

/** JST の日付キー（'YYYY-MM-DD'）。UTC+9 にずらして ISO 文字列から取る。 */
export function jstDayKey(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

export type AiEditQuotaResult =
  | { allowed: true; state: AiEditQuotaState }
  | { allowed: false; state: AiEditQuotaState; retryAfterSeconds: number };

/**
 * レート制限の判定（純粋関数）。
 * ウィンドウが変わっていれば数え直し、範囲内なら 1 回分を消費した
 * 状態を返す。超えた場合は消費せず、再試行までの目安秒数を返す。
 */
export function evaluateAiEditQuota(
  state: AiEditQuotaState,
  now: Date,
): AiEditQuotaResult {
  const minuteKey = Math.floor(now.getTime() / 60000);
  const dayKey = jstDayKey(now);
  const current: AiEditQuotaState = {
    minuteKey,
    minuteCount: state.minuteKey === minuteKey ? state.minuteCount : 0,
    dayKey,
    dayCount: state.dayKey === dayKey ? state.dayCount : 0,
  };
  if (current.minuteCount >= AI_EDIT_RATE_LIMIT_PER_MINUTE) {
    const msIntoMinute = now.getTime() % 60000;
    return {
      allowed: false,
      state: current,
      retryAfterSeconds: Math.max(1, Math.ceil((60000 - msIntoMinute) / 1000)),
    };
  }
  if (current.dayCount >= AI_EDIT_RATE_LIMIT_PER_DAY) {
    return { allowed: false, state: current, retryAfterSeconds: 3600 };
  }
  return {
    allowed: true,
    state: {
      ...current,
      minuteCount: current.minuteCount + 1,
      dayCount: current.dayCount + 1,
    },
  };
}

/** Firestore に保存された値からレート制限の状態を読み解く（寛容）。 */
export function readAiEditQuotaState(
  data: FirebaseFirestore.DocumentData | undefined,
): AiEditQuotaState {
  return {
    minuteKey:
      typeof data?.quotaMinuteKey === 'number' ? data.quotaMinuteKey : 0,
    minuteCount:
      typeof data?.quotaMinuteCount === 'number' ? data.quotaMinuteCount : 0,
    dayKey: typeof data?.quotaDayKey === 'string' ? data.quotaDayKey : '',
    dayCount: typeof data?.quotaDayCount === 'number' ? data.quotaDayCount : 0,
  };
}

// ─── 純粋関数: サイト設定（表示内容）の取り出しと変更要約 ───

/**
 * イベント設定から、AI編集が扱う特設サイトの表示内容だけを取り出す
 * （純粋関数）。スタンプラリーの表示内容はイベントドキュメントの
 * トップレベル項目（lib/event-site.ts の SiteSettings の形）で、
 * EventConfig も同じ形の項目を持つため、そのまま写す。
 * 広告・トップ掲載・各種料金などの課金まわりは AI編集の対象外なので
 * ここには含めない。
 */
export function pickAiSiteSettings(source: SiteSettings): SiteSettings {
  return {
    siteDescription: source.siteDescription,
    gourmetDefinition: source.gourmetDefinition,
    heroImageUrl: source.heroImageUrl,
    topVisual: source.topVisual,
    siteIconUrl: source.siteIconUrl,
    themeColor: source.themeColor,
    siteNotes: source.siteNotes,
    topBlocks: source.topBlocks,
    // チャット設定も出す（変更はサイト設定 PUT の chat 部分マージで
    // 行う。有料化は課金オプション契約が前提）。
    chat: source.chat,
  };
}

/**
 * イベント設定から、AI編集が扱う SEO 設定だけを取り出す（純粋関数）。
 * 保存値そのまま（未設定の項目は null = 自動生成）。
 */
export function pickAiSiteSeo(source: {
  siteSeoTitle: string | null;
  siteSeoDescription: string | null;
  siteSeoKeywords: string | null;
}): SiteSeo {
  return {
    title: source.siteSeoTitle,
    description: source.siteSeoDescription,
    keywords: source.siteSeoKeywords,
  };
}

/**
 * SEO 設定の保存前後の差分を、日本語の短い要約行にする（純粋関数）。
 * null への変更は「自動生成に戻しました」と表現する。
 */
export function summarizeSiteSeoDiff(
  before: SiteSeo,
  after: SiteSeo,
): string[] {
  const lines: string[] = [];
  const fields: { key: keyof SiteSeo; label: string }[] = [
    { key: 'title', label: 'SEOタイトル' },
    { key: 'description', label: 'SEOの説明文' },
    { key: 'keywords', label: 'SEOキーワード' },
  ];
  for (const { key, label } of fields) {
    if (before[key] === after[key]) continue;
    lines.push(
      after[key]
        ? `${label}を変更しました`
        : `${label}を自動生成に戻しました`,
    );
  }
  return lines;
}

/**
 * サイト設定（表示内容）の保存前後の差分を、日本語の短い要約行にする
 * （純粋関数）。AI が主催者へ報告するための文面と、編集履歴の要約に使う。
 */
export function summarizeSiteSettingsDiff(
  before: SiteSettings,
  after: SiteSettings,
): string[] {
  const lines: string[] = [];
  const same = (x: unknown, y: unknown) =>
    JSON.stringify(x) === JSON.stringify(y);
  if (before.themeColor !== after.themeColor) {
    lines.push(
      after.themeColor
        ? `テーマカラーを ${after.themeColor} に変更しました`
        : 'テーマカラーを未設定（サイト既定の色）に戻しました',
    );
  }
  if (!same(before.topVisual, after.topVisual)) {
    if (!after.topVisual) {
      lines.push('トップ画像の設定を解除しました');
    } else if (after.topVisual.mode === 'scrub') {
      lines.push(
        `トップ画像をスクラブ（${after.topVisual.images.length}枚）に変更しました`,
      );
    } else {
      lines.push(`トップ画像を変更しました（${after.topVisual.images.length}枚）`);
    }
  }
  if (before.heroImageUrl !== after.heroImageUrl) {
    lines.push('ヒーロー画像を変更しました');
  }
  if (before.siteIconUrl !== after.siteIconUrl) {
    lines.push('サイトのアイコン画像を変更しました');
  }
  if (before.siteDescription !== after.siteDescription) {
    lines.push('紹介文を変更しました');
  }
  if (before.gourmetDefinition !== after.gourmetDefinition) {
    lines.push('ご当地グルメの定義を変更しました');
  }
  if (!same(before.siteNotes, after.siteNotes)) {
    lines.push(`お知らせ（追加事項）を ${after.siteNotes.length} 件に変更しました`);
  }
  if (!same(before.topBlocks, after.topBlocks)) {
    lines.push(`トップの説明ブロックを ${after.topBlocks.length} 件に変更しました`);
  }
  return lines;
}

/**
 * ガチャ設定の変更要約（純粋関数）。AI編集の応答 summary と
 * 確認待ち（409）の提示内容に使う。
 */
export function summarizeGachaSettingsDiff(
  before: { gachaEnabled: boolean; gachaPrizes: GachaPrize[] },
  after: { gachaEnabled: boolean; gachaPrizes: GachaPrize[] },
): string[] {
  const lines: string[] = [];
  if (before.gachaEnabled !== after.gachaEnabled) {
    lines.push(
      after.gachaEnabled
        ? 'ガチャを有効にしました'
        : 'ガチャを無効にしました（発行済みの当選クーポンはそのまま使えます）',
    );
  }
  const describe = (prizes: GachaPrize[]) =>
    [...prizes]
      .sort((a, b) => a.rank - b.rank)
      .map(
        (p) =>
          `${p.rank}等「${p.name}」${p.probability}%${p.stock === null ? '' : `（上限${p.stock}本）`}`,
      )
      .join('、');
  const beforeText = describe(before.gachaPrizes);
  const afterText = describe(after.gachaPrizes);
  if (beforeText !== afterText) {
    lines.push(
      afterText
        ? `ガチャの景品を設定しました（${afterText}）`
        : 'ガチャの景品設定をすべて外しました',
    );
  }
  return lines;
}

// ─── Firestore 読み書き ───

function keysRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_AI_EDIT_KEYS_COLLECTION);
}

function logsRef(db: Firestore, eventId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_AI_EDIT_LOGS_COLLECTION);
}

function toIsoString(value: unknown): string | null {
  const timestamp = value as { toDate?: () => Date } | undefined;
  return timestamp?.toDate?.().toISOString() ?? null;
}

/**
 * AI編集キーを発行する。戻り値の key（平文）はこの一度だけ表示する前提。
 * ドキュメントにはハッシュだけを保存する。
 */
export async function issueAiEditKey(
  db: Firestore,
  eventId: string,
  label: string,
): Promise<AiEditKeyMaterial> {
  const material = generateAiEditKeyMaterial();
  const keyHash = await hashQueueKey(material.key);
  await keysRef(db, eventId).doc(material.keyId).set({
    keyHash,
    // キー単体から所属を引くための検索用ハッシュ（自分専用キーと同じ形。
    // 主催者キーの照合自体はプロジェクト配下の検索のままで変わらない）。
    keyLookupHash: aiEditKeyLookupHash(material.key),
    label,
    createdAt: FieldValue.serverTimestamp(),
    lastUsedAt: null,
    revokedAt: null,
  });
  return material;
}

function mapAiEditKeySummary(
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

/** 発行済みキーのメタ情報一覧（平文・ハッシュは出さない、新しい順）。 */
export async function listAiEditKeys(
  db: Firestore,
  eventId: string,
): Promise<AiEditKeySummary[]> {
  const snap = await keysRef(db, eventId).get();
  return snap.docs
    .map((doc) => mapAiEditKeySummary(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** キーを失効させる。存在しなければ false。 */
export async function revokeAiEditKey(
  db: Firestore,
  eventId: string,
  keyId: string,
): Promise<boolean> {
  const ref = keysRef(db, eventId).doc(keyId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  if (snap.data()?.revokedAt) return true;
  await ref.update({ revokedAt: FieldValue.serverTimestamp() });
  return true;
}

/**
 * キーが1件も無い場合のタイミング均一化用ダミー（lib/event-social.ts と
 * 同じ値。実際のキーとは一致しない）。
 */
const DUMMY_AI_EDIT_KEY_HASH =
  'scrypt$16384$8$1$mmV4w7GCRl8JUvzfPkJDYw$jAhcM__gqKRn5yNkGFL4mVlGChUCkzzhadXAPOIzvpE';

export interface VerifiedAiEditKey {
  keyId: string;
  label: string;
}

/**
 * AI側 API のキー認証。イベントの有効な（未失効の）キーのいずれかと
 * 一致すれば、そのキーの情報を返す。一致するキーが1件も無い場合は
 * ダミー照合で時間を均し、「キーが発行されているか」を時間差で
 * 推測させない。
 */
export async function verifyAiEditKey(
  db: Firestore,
  eventId: string,
  presented: string | null | undefined,
): Promise<VerifiedAiEditKey | null> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return null;
  const snap = await keysRef(db, eventId).get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return !data.revokedAt && typeof data.keyHash === 'string' && data.keyHash;
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_AI_EDIT_KEY_HASH);
    return null;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      return {
        keyId: doc.id,
        label: typeof doc.data().label === 'string' ? doc.data().label : '',
      };
    }
  }
  return null;
}

/**
 * キーの有効期限切れ判定（純粋関数）。現在の発行では expiresAt を
 * 保存していない（失効だけ）ため通常は false。将来 expiresAt
 * （Timestamp / Date / ISO文字列）を持つキーが入っても、期限切れを
 * 有効として扱わないための防御（接続URL /ai-connect/{key} では
 * 無効・失効済み・期限切れを区別せず同じ 404 に倒す）。
 */
export function isAiEditKeyExpired(
  data: FirebaseFirestore.DocumentData | undefined,
  now: Date = new Date(),
): boolean {
  const raw = data?.expiresAt;
  if (!raw) return false;
  const date =
    typeof raw?.toDate === 'function'
      ? raw.toDate()
      : raw instanceof Date
        ? raw
        : typeof raw === 'string'
          ? new Date(raw)
          : null;
  if (!date || Number.isNaN(date.getTime())) return false;
  return date.getTime() <= now.getTime();
}

export interface ResolvedAiEditKey {
  eventId: string;
  keyId: string;
  label: string;
}

/**
 * キー単体から所属プロジェクトを特定する（発見エンドポイントと
 * 接続URL /ai-connect/{key} 用）。
 * 主催者がプロジェクトIDを知らなくてよいよう、AI はキーだけで接続し、
 * まずこの関数で自分のプロジェクトを引く（初詣と同じ作法）。
 * 検索用ハッシュ（keyLookupHash）でコレクショングループ検索して候補を
 * 絞り、本照合は従来どおり scrypt で行う。失効済み・期限切れは
 * 候補から外す。
 * 検索用ハッシュを持たない旧キー（この変更前に発行されたキー）は
 * 引けないため、主催者に再発行してもらう前提。
 */
export async function findAiEditKeyEvent(
  db: Firestore,
  presented: string | null | undefined,
): Promise<ResolvedAiEditKey | null> {
  const key = typeof presented === 'string' ? presented.trim() : '';
  if (!key) return null;
  const snap = await db
    .collectionGroup(EVENT_AI_EDIT_KEYS_COLLECTION)
    .where('keyLookupHash', '==', aiEditKeyLookupHash(key))
    .get();
  const candidates = snap.docs.filter((doc) => {
    const data = doc.data();
    return (
      !data.revokedAt &&
      !isAiEditKeyExpired(data) &&
      typeof data.keyHash === 'string' &&
      data.keyHash
    );
  });
  if (candidates.length === 0) {
    await verifyQueueKeyHash(key, DUMMY_AI_EDIT_KEY_HASH);
    return null;
  }
  for (const doc of candidates) {
    if (await verifyQueueKeyHash(key, doc.data().keyHash as string)) {
      const eventRef = doc.ref.parent.parent;
      if (!eventRef) continue;
      return {
        eventId: eventRef.id,
        keyId: doc.id,
        label: typeof doc.data().label === 'string' ? doc.data().label : '',
      };
    }
  }
  return null;
}

export type ConsumeAiEditQuotaResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * レート制限の消費（キー単位）。キーのドキュメントにカウンタを持ち、
 * トランザクションで判定と加算を同時に行う。あわせて最終利用時刻も
 * 更新する。制限を超えた場合は消費しない。
 */
export async function consumeAiEditQuota(
  db: Firestore,
  eventId: string,
  keyId: string,
  now: Date = new Date(),
): Promise<ConsumeAiEditQuotaResult> {
  const ref = keysRef(db, eventId).doc(keyId);
  return db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) return { allowed: false, retryAfterSeconds: 60 };
    const result = evaluateAiEditQuota(
      readAiEditQuotaState(snap.data()),
      now,
    );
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

// ─── 編集履歴 ───

/** AI が行った変更を履歴に1件記録する。 */
export async function recordAiEditLog(
  db: Firestore,
  eventId: string,
  entry: {
    keyId: string;
    keyLabel: string;
    action: string;
    target: string;
    summary: string;
  },
): Promise<void> {
  await logsRef(db, eventId).doc().set({
    keyId: entry.keyId,
    keyLabel: entry.keyLabel,
    action: entry.action,
    target: entry.target,
    summary: entry.summary,
    at: FieldValue.serverTimestamp(),
  });
}

function mapAiEditLog(
  id: string,
  data: FirebaseFirestore.DocumentData,
): AiEditLogEntry {
  return {
    id,
    keyId: typeof data.keyId === 'string' ? data.keyId : '',
    keyLabel: typeof data.keyLabel === 'string' ? data.keyLabel : '',
    action: typeof data.action === 'string' ? data.action : '',
    target: typeof data.target === 'string' ? data.target : '',
    summary: typeof data.summary === 'string' ? data.summary : '',
    at: toIsoString(data.at),
  };
}

/** 編集履歴（新しい順）。管理画面の表示用。 */
export async function listAiEditLogs(
  db: Firestore,
  eventId: string,
  limit: number = AI_EDIT_LOG_LIST_LIMIT,
): Promise<AiEditLogEntry[]> {
  const snap = await logsRef(db, eventId).get();
  return snap.docs
    .map((doc) => mapAiEditLog(doc.id, doc.data()))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
    .slice(0, limit);
}
