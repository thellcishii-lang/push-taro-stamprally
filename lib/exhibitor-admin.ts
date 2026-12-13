// lib/exhibitor-admin.ts
// 主催者による参加店の基本情報の編集と削除。
//
// - 編集（updateExhibitorBasicInfo）: 名前・メールアドレス・アカウントの
//   種類（参加店／協賛）を直す。登録（lib/exhibitor-access.ts の
//   registerExhibitor）と同じ検証を通し、メールアドレスの重複は
//   同一プロジェクト内で 409 にする。アクセスコード（パスワード）の
//   ハッシュには一切触らない（メールを変えるとログインに使うメールも
//   変わるが、パスワードはそのまま使える）。
// - 削除（deleteExhibitor）: 履歴のある参加店は消せない。クーポン
//   （店舗発行で承認待ちのものも同じコレクションにいる）、スタンプ、
//   レビュー、支払い記録、プッシュ送信の申請、広告・トップ掲載の
//   契約記録、店舗課金の契約（Stripe 連携中・未払い確定など）が
//   1つでもあれば 409 で理由を返す。履歴が無い誤登録だけを消せる。
//   参加店ドキュメント自体に載る設定（公開プロフィール・広告の内容・
//   回転QRの秘密・表示用トークン）はドキュメントごと消える。
//   店舗課金の空レコード（無料登録の印など、契約の実体が無いもの）は
//   残骸として一緒に消す。
//
// チェックポイント設定（番号・認証方法）の更新は
// lib/event-coupon.ts の updateExhibitorCheckpointSettings が担う。
// スポット（kind='spot'）はチェックポイント専用アカウントで、
// メールアドレスもログインも持たないため、種類の変更は
// スポットとの間では行えない（名前の編集と削除だけが対象）。
import { db } from './firebase-admin';
import {
  EVENT_COUPONS_COLLECTION,
  EVENT_EXHIBITORS_COLLECTION,
  defaultStampMethods,
  getExhibitor,
  listExhibitors,
  type EventExhibitor,
  type ExhibitorKind,
} from './event-coupon';
import {
  isValidExhibitorEmail,
  normalizeExhibitorEmail,
} from './exhibitor-access';
import { generateStampCode } from './stamp-qr';
import {
  BILLING_PAYMENTS_COLLECTION,
  SHOP_BILLINGS_COLLECTION,
} from './event-billing';
import { EVENT_REVIEWS_COLLECTION } from './event-review';
import { EVENT_STAMPS_COLLECTION } from './event-stamp';
import { AD_PLACEMENTS_COLLECTION } from './event-ads';
import { TOP_PLACEMENTS_COLLECTION } from './event-placement';
import { EVENT_PUSH_REQUESTS_COLLECTION } from './event-push-request';

function exhibitorRef(eventId: string, exhibitorId: string) {
  return db
    .collection('events')
    .doc(eventId)
    .collection(EVENT_EXHIBITORS_COLLECTION)
    .doc(exhibitorId);
}

function eventCollection(eventId: string, name: string) {
  return db.collection('events').doc(eventId).collection(name);
}

/** その参加店に紐づくレコードが1件でもあるか（履歴チェック用）。 */
async function hasAnyRecord(
  eventId: string,
  collectionName: string,
  exhibitorId: string,
): Promise<boolean> {
  const snap = await eventCollection(eventId, collectionName)
    .where('exhibitorId', '==', exhibitorId)
    .limit(1)
    .get();
  return !snap.empty;
}

// ─── 基本情報の編集 ───

export type UpdateExhibitorBasicInfoResult =
  | { ok: true; exhibitor: EventExhibitor }
  | { ok: false; status: number; error: string };

const EXHIBITOR_KINDS: readonly ExhibitorKind[] = [
  'shop',
  'advertiser',
  'spot',
];

/**
 * 参加店の基本情報（名前・メールアドレス・種類）を更新する。
 * 指定された項目だけを更新する（undefined の項目は触らない）。
 * アクセスコードのハッシュには触らない。
 */
export async function updateExhibitorBasicInfo(
  eventId: string,
  exhibitorId: string,
  input: { name?: unknown; email?: unknown; kind?: unknown },
): Promise<UpdateExhibitorBasicInfoResult> {
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return { ok: false, status: 404, error: '参加店が見つかりません' };
  }

  const patch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.trim()) {
      return { ok: false, status: 400, error: '参加店名が必要です' };
    }
    patch.name = input.name.trim();
  }

  let nextKind = exhibitor.kind;
  if (input.kind !== undefined) {
    if (
      typeof input.kind !== 'string' ||
      !EXHIBITOR_KINDS.includes(input.kind as ExhibitorKind)
    ) {
      return {
        ok: false,
        status: 400,
        error: 'アカウントの種類が不正です',
      };
    }
    nextKind = input.kind as ExhibitorKind;
    if (nextKind !== exhibitor.kind) {
      // スポットはログインもメールも持たない別物なので、種類の変更は
      // 参加店と協賛の間だけに限る。
      if (exhibitor.kind === 'spot' || nextKind === 'spot') {
        return {
          ok: false,
          status: 400,
          error: 'スポットの種類は変更できません',
        };
      }
      patch.kind = nextKind;
      if (nextKind === 'advertiser') {
        // 協賛はチェックポイントではないため、スタンプコードと
        // チェックポイント番号は持たない形にそろえる。
        patch.stampCode = null;
        patch.checkpointNumber = null;
      } else {
        // 参加店に戻すときは、チェックポイントとして必要な
        // スタンプコードと認証方法の既定値を補う。
        if (!exhibitor.stampCode) patch.stampCode = generateStampCode();
        if (exhibitor.stampMethods.length === 0) {
          patch.stampMethods = defaultStampMethods('shop');
        }
      }
    }
  }

  if (input.email !== undefined) {
    if (nextKind === 'spot') {
      return {
        ok: false,
        status: 400,
        error: 'スポットにはメールアドレスを設定できません',
      };
    }
    if (typeof input.email !== 'string' || !input.email.trim()) {
      return {
        ok: false,
        status: 400,
        error: 'メールアドレスが必要です',
      };
    }
    const email = normalizeExhibitorEmail(input.email);
    if (!isValidExhibitorEmail(email)) {
      return {
        ok: false,
        status: 400,
        error: 'メールアドレスの形式が正しくありません',
      };
    }
    if (email !== exhibitor.email) {
      // 重複判定はログイン照合と同じく、閉店扱いのレコードを対象外にする。
      const conflict = (await listExhibitors(eventId)).find(
        (other) =>
          other.id !== exhibitorId &&
          !other.closedAt &&
          other.email !== null &&
          normalizeExhibitorEmail(other.email) === email,
      );
      if (conflict) {
        return {
          ok: false,
          status: 409,
          error: 'そのメールアドレスはこのプロジェクトで既に登録されています',
        };
      }
    }
    patch.email = email;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, status: 400, error: '変更項目がありません' };
  }
  await exhibitorRef(eventId, exhibitorId).update(patch);
  const updated = await getExhibitor(eventId, exhibitorId);
  if (!updated) {
    return { ok: false, status: 404, error: '参加店が見つかりません' };
  }
  return { ok: true, exhibitor: updated };
}

// ─── 削除 ───

export type DeleteExhibitorResult =
  | { ok: true }
  | { ok: false; status: number; error: string; blockers: string[] };

/**
 * 店舗課金レコードに「契約の実体」があるか。
 * 無料の自己申込では契約なしの印として status='active'・月額0・
 * Stripe 未連携のレコードが作られる。それは履歴ではなく残骸として
 * 削除時に一緒に消す。Stripe 連携がある、未払い・停止中である、
 * 月額が設定されている（手動入金の運用）場合は実体ありとみなす。
 */
export function shopBillingHasSubstance(data: Record<string, unknown>): boolean {
  if (typeof data.stripeCustomerId === 'string' && data.stripeCustomerId) {
    return true;
  }
  if (
    typeof data.stripeSubscriptionId === 'string' &&
    data.stripeSubscriptionId
  ) {
    return true;
  }
  if (data.status === 'past_due' || data.status === 'suspended') return true;
  if (
    data.status === 'active' &&
    typeof data.monthlyAmount === 'number' &&
    data.monthlyAmount > 0
  ) {
    return true;
  }
  return false;
}

/**
 * 参加店を削除する。履歴・契約の実体が1つでもあれば 409 で
 * 理由（blockers）を返し、何も消さない。履歴が無ければ参加店
 * ドキュメントと、実体の無い店舗課金レコード（残骸）を消す。
 */
export async function deleteExhibitor(
  eventId: string,
  exhibitorId: string,
): Promise<DeleteExhibitorResult> {
  const exhibitor = await getExhibitor(eventId, exhibitorId);
  if (!exhibitor) {
    return {
      ok: false,
      status: 404,
      error: '参加店が見つかりません',
      blockers: [],
    };
  }

  const [
    hasCoupons,
    hasStamps,
    hasReviews,
    hasPayments,
    hasPushRequests,
    adPlacementSnap,
    topPlacementSnap,
    billingSnap,
    applicationsSnap,
  ] = await Promise.all([
    hasAnyRecord(eventId, EVENT_COUPONS_COLLECTION, exhibitorId),
    hasAnyRecord(eventId, EVENT_STAMPS_COLLECTION, exhibitorId),
    hasAnyRecord(eventId, EVENT_REVIEWS_COLLECTION, exhibitorId),
    hasAnyRecord(eventId, BILLING_PAYMENTS_COLLECTION, exhibitorId),
    hasAnyRecord(eventId, EVENT_PUSH_REQUESTS_COLLECTION, exhibitorId),
    eventCollection(eventId, AD_PLACEMENTS_COLLECTION)
      .doc(exhibitorId)
      .get(),
    eventCollection(eventId, TOP_PLACEMENTS_COLLECTION)
      .doc(exhibitorId)
      .get(),
    eventCollection(eventId, SHOP_BILLINGS_COLLECTION)
      .doc(exhibitorId)
      .get(),
    eventCollection(eventId, 'applications')
      .where('plannedExhibitorId', '==', exhibitorId)
      .limit(1)
      .get(),
  ]);

  const blockers: string[] = [];
  if (hasCoupons) blockers.push('クーポン');
  if (hasStamps) blockers.push('スタンプの履歴');
  if (hasReviews) blockers.push('レビュー');
  if (hasPayments) blockers.push('支払い記録');
  if (hasPushRequests) blockers.push('プッシュ送信の申請');
  if (adPlacementSnap.exists) blockers.push('広告の契約記録');
  // 広告の申請版・掲載版そのものも履歴として守る（無料運用で契約記録が
  // 無い協賛・参加店でも、広告内容ごと消えないようにする）。
  const exhibitorDoc = await exhibitorRef(eventId, exhibitorId).get();
  const adData = exhibitorDoc.data()?.ad as
    | { live?: unknown; pending?: unknown }
    | undefined;
  if (adData && (adData.live || adData.pending)) {
    blockers.push('広告の申請・掲載内容');
  }
  if (!applicationsSnap.empty) blockers.push('広告の申込記録');
  if (topPlacementSnap.exists) blockers.push('トップ掲載の契約記録');
  const billingIsLeftover =
    billingSnap.exists && !shopBillingHasSubstance(billingSnap.data() ?? {});
  if (billingSnap.exists && !billingIsLeftover) {
    blockers.push('店舗課金の契約記録');
  }

  if (blockers.length > 0) {
    return {
      ok: false,
      status: 409,
      error: `この${exhibitor.kind === 'advertiser' ? '広告主' : '参加店'}には履歴があるため削除できません（${blockers.join('、')}）`,
      blockers,
    };
  }

  if (billingIsLeftover) {
    await eventCollection(eventId, SHOP_BILLINGS_COLLECTION)
      .doc(exhibitorId)
      .delete();
  }
  await exhibitorRef(eventId, exhibitorId).delete();
  return { ok: true };
}
