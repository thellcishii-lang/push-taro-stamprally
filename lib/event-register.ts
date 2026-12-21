// lib/event-register.ts
// Push-taro.スタンプラリー の来場者登録（events/{eventId} 配下への配置）。
//
// - 本人確認の方式は契約のデータ上のスイッチ（organizers.smsAuthEnabled）で
//   切り替わる。画面にトグルは無い。
//   - SMSオン: Firebase Phone Auth（SMS認証）。電話番号がその人の識別キーに
//     なる（再登録によるクーポンの二重取得を防ぐため）。
//   - SMSオフ（既定）: 端末認証。匿名認証の uid（端末に保持される識別子）が
//     識別キーになり、電話番号は一切集めない。
// - members/{memberId}: 本人確認レコード。memberId は識別キー（電話番号 or
//   端末 uid）の SHA-256 ハッシュで、キーそのものをドキュメントIDにしない。
//   方式B（keep-phones）では日次リセットでも残り、イベント終了時に消去される。
// - subscribers/{memberId}: プッシュ購読（FCMトークン）。1つの本人キーにつき
//   1購読とし、再登録はトークンの更新として扱う。日次リセットで両方式とも
//   消去される。
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db, messaging } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, EventConfig, jstDateString, localeTopic } from './event';
import { isLocale, normalizeLocale, type Locale } from './i18n';
import { getEvent } from './event-store';
import { memberIdForDevice } from './event-coupon';
import { getMemberAlias } from './member-alias';
import { isPortalEventMuted, recordPortalMembership } from './portal';
import { syncUnifiedPortalTile } from './portal-link';
import type { AgeBand, Gender } from './member-demographics';
import {
  SUBSCRIBER_CARRY_FIELD,
  subscriberCarryRestoreFields,
} from './authenticator';

export function memberIdForPhone(phoneE164: string): string {
  return createHash('sha256').update(phoneE164.trim()).digest('hex');
}

export type RegistrationRejection =
  | 'not-live'
  | 'before-period'
  | 'after-period'
  | 'cap-reached';

export type RegistrationDecision =
  | { allowed: true }
  | { allowed: false; reason: RegistrationRejection };

/**
 * 登録可否の判定（純粋関数）。
 * - 状態が live で、開催期間内（JST の今日が startDate〜endDate）のときだけ登録できる。
 * - 購読者上限は「新規登録」にだけ効く。登録済みの人の再登録（トークン更新）は
 *   上限に達していても通す（枠は既に確保されているため）。
 */
export function evaluateRegistration(
  event: Pick<EventConfig, 'status' | 'startDate' | 'endDate' | 'subscriberCap'>,
  today: string,
  subscriberCount: number,
  alreadyRegistered: boolean,
): RegistrationDecision {
  if (event.status !== 'live') return { allowed: false, reason: 'not-live' };
  if (today < event.startDate) return { allowed: false, reason: 'before-period' };
  if (today > event.endDate) return { allowed: false, reason: 'after-period' };
  if (!alreadyRegistered && subscriberCount >= event.subscriberCap) {
    return { allowed: false, reason: 'cap-reached' };
  }
  return { allowed: true };
}

const REJECTION_RESPONSES: Record<
  RegistrationRejection,
  { status: number; error: string }
> = {
  'not-live': { status: 403, error: 'このイベントは現在登録を受け付けていません' },
  'before-period': { status: 403, error: 'このイベントはまだ開催前です' },
  'after-period': { status: 403, error: 'このイベントは終了しました' },
  'cap-reached': { status: 409, error: '登録上限に達しました' },
};

export type RegisterVisitorResult =
  | { ok: true; memberId: string }
  | { ok: false; status: number; error: string };

function eventRef(eventId: string) {
  return db.collection('events').doc(eventId);
}

export async function registerEventVisitor(
  eventId: string,
  input: {
    phoneE164: string;
    fcmToken: string;
    lang?: string;
    ageBand?: AgeBand;
    gender?: Gender;
    now?: Date;
  },
): Promise<RegisterVisitorResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  return registerMember(
    eventId,
    event,
    memberIdForPhone(input.phoneE164),
    { phone: input.phoneE164 },
    input,
  );
}

/**
 * 端末認証（SMSオフ時）の来場者登録。本人キーは匿名認証の uid
 * （端末に保持される識別子）で、members レコードに電話番号は持たない。
 * 登録可否・上限・配信トピックの扱いは電話登録と同一。
 */
export async function registerEventDeviceVisitor(
  eventId: string,
  input: {
    deviceUid: string;
    fcmToken: string;
    lang?: string;
    ageBand?: AgeBand;
    gender?: Gender;
    now?: Date;
  },
): Promise<RegisterVisitorResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  // ポータル引き継ぎで別名が付いた端末は、本人の memberId で登録する
  const baseMemberId = memberIdForDevice(input.deviceUid);
  const memberId =
    (await getMemberAlias(baseMemberId).catch(() => null)) ?? baseMemberId;
  return registerMember(
    eventId,
    event,
    memberId,
    { authMethod: 'device', deviceUid: input.deviceUid },
    input,
  );
}

/**
 * 登録の本体（本人キーの導出だけが方式で異なり、以降は共通）。
 * memberCreateFields は members レコードの新規作成時だけ書く本人キー
 * まわりの項目（電話番号 or 端末識別子）。
 */
async function registerMember(
  eventId: string,
  event: EventConfig,
  memberId: string,
  memberCreateFields: Record<string, unknown>,
  input: {
    fcmToken: string;
    lang?: string;
    ageBand?: AgeBand;
    gender?: Gender;
    now?: Date;
  },
): Promise<RegisterVisitorResult> {
  const now = input.now ?? new Date();
  const today = jstDateString(now);
  const subscribersRef = eventRef(eventId).collection(EVENT_SUBCOLLECTIONS.subscribers);
  const membersRef = eventRef(eventId).collection(EVENT_SUBCOLLECTIONS.members);
  const subscriberRef = subscribersRef.doc(memberId);
  const memberRef = membersRef.doc(memberId);

  const [subscriberSnap, memberSnap] = await Promise.all([
    subscriberRef.get(),
    memberRef.get(),
  ]);
  const alreadyRegistered = subscriberSnap.exists;

  let subscriberCount = 0;
  if (!alreadyRegistered) {
    const countSnap = await subscribersRef.count().get();
    subscriberCount = countSnap.data().count;
  }

  const decision = evaluateRegistration(event, today, subscriberCount, alreadyRegistered);
  if (!decision.allowed) {
    const response = REJECTION_RESPONSES[decision.reason];
    return { ok: false, status: response.status, error: response.error };
  }

  // Authenticator 引き継ぎで預けられた進行状態（スタンプの周・ログイン
  // ボーナス等。lib/authenticator.ts）が members にあれば、今回の登録で
  // 購読者ドキュメントへ復元して預かり分を消す。
  const carryFields = memberSnap.exists
    ? subscriberCarryRestoreFields(
        memberSnap.data()?.[SUBSCRIBER_CARRY_FIELD],
        subscriberSnap.exists ? subscriberSnap.data() : null,
      )
    : {};
  const hasCarry =
    memberSnap.exists &&
    memberSnap.data()?.[SUBSCRIBER_CARRY_FIELD] !== undefined;

  const batch = db.batch();
  if (!memberSnap.exists) {
    batch.set(memberRef, {
      ...memberCreateFields,
      // 年代・性別は任意取得。送られなかった場合は null で保存し、
      // 集計側で「未回答」として扱えるようにする。
      ageBand: input.ageBand ?? null,
      gender: input.gender ?? null,
      createdAt: FieldValue.serverTimestamp(),
      lastRegisteredAt: FieldValue.serverTimestamp(),
    });
  } else {
    // 再登録（トークン付け直し等）で送られなかった項目は上書きしない。
    // 送られた場合だけ更新する。
    const memberUpdate: Record<string, unknown> = {
      lastRegisteredAt: FieldValue.serverTimestamp(),
      // 預かり分は今回の登録で購読者へ復元したため消す
      ...(hasCarry ? { [SUBSCRIBER_CARRY_FIELD]: FieldValue.delete() } : {}),
    };
    if (input.ageBand !== undefined) memberUpdate.ageBand = input.ageBand;
    if (input.gender !== undefined) memberUpdate.gender = input.gender;
    batch.update(memberRef, memberUpdate);
  }
  // 言語は個人の選択を優先し、無ければイベントのデフォルト言語で登録する
  const lang = normalizeLocale(input.lang, event.defaultLocale);
  const previousLang = alreadyRegistered
    ? normalizeLocale(subscriberSnap.data()?.lang, event.defaultLocale)
    : null;
  // 再登録はトークンの更新として扱うため、購読者ドキュメントの他の項目
  // （stampRound・ログインボーナス・入場用QR・お知らせ最終確認時刻）は
  // 上書きで消さずに残す（merge）。引き継ぎの預かり分もここで復元する。
  batch.set(
    subscriberRef,
    {
      memberId,
      fcmToken: input.fcmToken,
      lang,
      registeredDate: today,
      ...carryFields,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();

  // マルチテナント: 参加先としてポータルの逆引きに積む（失敗しても登録は成立）。
  try {
    await recordPortalMembership(memberId, eventId);
  } catch (error) {
    console.warn('[EVENT] ポータルの参加先記録をスキップ:', error);
  }

  // 共通ポータル（push-taro.com）へも参加先タイルを送る。連携の共有
  // シークレットが未設定の間は何も起きない（失敗しても登録は成立）。
  try {
    const freshSubscriber = await subscriberRef.get();
    await syncUnifiedPortalTile({
      eventId,
      memberId,
      event,
      subscriberData: freshSubscriber.data(),
    });
  } catch (error) {
    console.warn('[EVENT] 共通ポータルのタイル同期をスキップ:', error);
  }

  // 配信は言語別 FCM トピック宛て。失敗しても登録自体は成立させる。
  // 言語が変わった再登録では、旧言語のトピックから外して付け替える。
  // ポータルで通知オフにした先には付け直さない（オフ＝配信自体が止まる）。
  try {
    if (previousLang && previousLang !== lang) {
      await messaging.unsubscribeFromTopic(
        [input.fcmToken],
        localeTopic(eventId, previousLang),
      );
    }
    const muted = await isPortalEventMuted(memberId, eventId).catch(
      () => false,
    );
    if (!muted) {
      await messaging.subscribeToTopic([input.fcmToken], localeTopic(eventId, lang));
    }
  } catch (error) {
    console.warn('[EVENT] FCMトピック登録をスキップ:', error);
  }

  return { ok: true, memberId };
}

export type UpdateLanguageResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * 登録済み購読者の言語を変更する（来場者画面の言語切替から呼ぶ）。
 * 購読者レコードの lang と、言語別 FCM トピックの付け替えを一緒に行う。
 */
export async function updateSubscriberLanguage(
  eventId: string,
  memberId: string,
  lang: Locale,
): Promise<UpdateLanguageResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const ref = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { ok: false, status: 404, error: '登録が見つかりません' };
  }
  const data = snap.data() ?? {};
  const previous = normalizeLocale(data.lang, event.defaultLocale);
  if (previous === lang) return { ok: true };

  await ref.update({ lang, updatedAt: FieldValue.serverTimestamp() });

  const token = typeof data.fcmToken === 'string' ? data.fcmToken : '';
  if (token) {
    try {
      await messaging.unsubscribeFromTopic([token], localeTopic(eventId, previous));
      // ポータルで通知オフにした先には付け直さない
      const muted = await isPortalEventMuted(memberId, eventId).catch(
        () => false,
      );
      if (!muted) {
        await messaging.subscribeToTopic([token], localeTopic(eventId, lang));
      }
    } catch (error) {
      console.warn('[EVENT] 言語変更時のトピック付け替えをスキップ:', error);
    }
  }
  return { ok: true };
}
