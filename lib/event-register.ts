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
// - subscribers/{memberId}: プッシュ購読（FCMトークン）。同じ人でも
//   開く場所（ホーム画面のアプリ／ポータル経由のブラウザ／入れ直した
//   アイコン）ごとに別のトークンになるため、トークンは集合で保持し、
//   後から登録した場所が前の場所の通知を止めないようにする（上限
//   MAX_SUBSCRIBER_TOKENS 件、古い順に外す）。プロジェクトは常設で
//   日次リセットの実行経路が無いため、購読は期間中保持される。消去と
//   トピック解除は、本人の通知オフ・引き継ぎ・終了処理・無効トークンの
//   整理でのみ行う。本人が通知をオフにした場合は pushOptOut を立て、
//   許可済み端末の自動付け直し（heal）で勝手に戻らないようにする。
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db, messaging } from './firebase-admin';
import { EVENT_SUBCOLLECTIONS, EventConfig, jstDateString, localeTopic } from './event';
import { isLocale, normalizeLocale, SUPPORTED_LOCALES, type Locale } from './i18n';
import { getEvent } from './event-store';
import { memberIdForDevice } from './event-coupon';
import { getMemberAlias } from './member-alias';
import {
  isPortalEventMuted,
  recordPortalMembership,
  setPortalEventMuted,
} from './portal';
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
  | { ok: true; memberId: string; pushEnabled: boolean }
  | { ok: false; status: number; error: string };

function eventRef(eventId: string) {
  return db.collection('events').doc(eventId);
}

/** 1人分として保持する FCM トークンの上限（開く場所の数ぶん） */
export const MAX_SUBSCRIBER_TOKENS = 5;

/**
 * 購読者ドキュメントから有効な FCM トークンの一覧を取り出す（純関数）。
 * 新形式の fcmTokens（配列）と旧形式の fcmToken（単一）の両方を読む。
 */
export function subscriberTokens(
  data: Record<string, unknown> | null | undefined,
): string[] {
  if (!data) return [];
  const tokens: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === 'string' && value && !tokens.includes(value)) {
      tokens.push(value);
    }
  };
  if (Array.isArray(data.fcmTokens)) {
    for (const value of data.fcmTokens) push(value);
  }
  push(data.fcmToken);
  return tokens;
}

/**
 * 既存トークン集合へ新しいトークンを加える（純関数）。
 * 新しいトークンは末尾（最新）へ置き、上限を超えた分は古い順に外す。
 * 外したトークンは dropped で返し、呼び出し側がトピックから解除する。
 */
export function mergeSubscriberTokens(
  existing: string[],
  incoming: string,
  cap: number = MAX_SUBSCRIBER_TOKENS,
): { tokens: string[]; dropped: string[] } {
  const tokens = existing.filter((token) => token !== incoming);
  tokens.push(incoming);
  const dropped: string[] = [];
  while (tokens.length > cap) {
    const oldest = tokens.shift();
    if (oldest) dropped.push(oldest);
  }
  return { tokens, dropped };
}

/**
 * 言語別 FCM トピックの所属を「その言語のトピックだけ」に揃え直す。
 *
 * トークンは「開く場所」ごとに別になるため、本人の全トークンを
 * 同じ扱いにする。後から登録した場所が前の場所のトークンを
 * トピックから外して通知を止めることはしない。
 *
 * - droppedTokens（上限超過で集合から外したトークン）は全言語の
 *   トピックから外す。
 * - 保持中の全トークンは、自分の言語以外のトピックから外してから、
 *   自分の言語のトピックへ登録する。
 * - 個々の解除・登録の失敗は握りつぶし（警告ログのみ）、呼び出し元の
 *   登録・言語変更自体は必ず成功させる。
 */
async function syncLocaleTopicMembership(
  eventId: string,
  tokens: string[],
  lang: Locale,
  droppedTokens: string[] = [],
): Promise<void> {
  if (droppedTokens.length > 0) {
    for (const locale of SUPPORTED_LOCALES) {
      try {
        await messaging.unsubscribeFromTopic(
          droppedTokens,
          localeTopic(eventId, locale),
        );
      } catch (error) {
        console.warn('[EVENT] 外したトークンのトピック解除をスキップ:', error);
      }
    }
  }
  if (tokens.length === 0) return;
  for (const locale of SUPPORTED_LOCALES) {
    if (locale === lang) continue;
    try {
      await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
    } catch (error) {
      console.warn('[EVENT] トピック解除をスキップ:', error);
    }
  }
  try {
    await messaging.subscribeToTopic(tokens, localeTopic(eventId, lang));
  } catch (error) {
    console.warn('[EVENT] FCMトピック登録をスキップ:', error);
  }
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
    /**
     * 登録のきっかけ。'heal' は許可済み端末が開いたときの自動付け直しで、
     * 本人が通知をオフにしている（pushOptOut）場合は登録し直さない。
     * 未指定・'explicit' は本人の明示的な有効化として扱い、オフを解除する。
     */
    source?: 'heal' | 'explicit';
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
    /** 登録のきっかけ（registerEventVisitor と同じ意味） */
    source?: 'heal' | 'explicit';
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
    source?: 'heal' | 'explicit';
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
  const previousData = alreadyRegistered ? subscriberSnap.data() : undefined;
  // 本人が通知をオフにしている場合、許可済み端末の自動付け直し（heal）では
  // 勝手に戻さない。本人レコードだけ揃えて、購読には触れずに返す。
  // 明示的な有効化（バナーのタップ）ではこの分岐に入らず、オフが解除される。
  if (previousData?.pushOptOut === true && input.source === 'heal') {
    await batch.commit();
    return { ok: true, memberId, pushEnabled: false };
  }
  // トークンは開く場所ごとに別になるため、既存分へ加える形で保持する
  // （後から開いた場所が前の場所の通知を止めない）。上限を超えた古い
  // トークンは外し、トピックからも解除する。
  const { tokens, dropped } = mergeSubscriberTokens(
    subscriberTokens(previousData),
    input.fcmToken,
  );
  // 再登録はトークンの更新として扱うため、購読者ドキュメントの他の項目
  // （stampRound・ログインボーナス・入場用QR・お知らせ最終確認時刻）は
  // 上書きで消さずに残す（merge）。引き継ぎの預かり分もここで復元する。
  batch.set(
    subscriberRef,
    {
      memberId,
      // 旧形式の読み取り（単一トークン前提の箇所）向けに最新分も残す
      fcmToken: input.fcmToken,
      fcmTokens: tokens,
      // 明示的な有効化でオフ状態を解除する
      pushOptOut: false,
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

  // 明示的な有効化（バナーのタップ）は通知オフの解除でもある:
  // ポータルのミュート記録も外す（失敗しても登録自体は成立させる）。
  if (input.source === 'explicit') {
    try {
      await setPortalEventMuted(memberId, eventId, false);
    } catch (error) {
      console.warn('[EVENT] ポータルの通知オフ解除をスキップ:', error);
    }
  }

  // 配信は言語別 FCM トピック宛て。本人の全トークンの所属を現在の
  // 言語に揃え直す（失敗しても登録自体は成立させる）。
  // ポータルで通知オフにした先には付け直さない（オフ＝配信自体が止まる）。
  // ミュート判定に失敗したときは付け直さない側（オフ側）に倒す。
  const portalMuted = await isPortalEventMuted(memberId, eventId).catch(
    () => true,
  );
  if (!portalMuted) {
    await syncLocaleTopicMembership(eventId, tokens, lang, dropped);
  }

  return { ok: true, memberId, pushEnabled: !portalMuted };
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

  const tokens = subscriberTokens(data);
  // ミュート判定に失敗したときは付け直さない側（オフ側）に倒す
  const portalMuted =
    tokens.length > 0
      ? await isPortalEventMuted(memberId, eventId).catch(() => true)
      : false;
  if (tokens.length > 0 && !portalMuted) {
    // 旧言語だけでなく、自分の言語以外の全トピックから外して揃え直す
    // （過去に解除が失敗して残っていても、ここで修復される）。
    await syncLocaleTopicMembership(eventId, tokens, lang);
  }
  return { ok: true };
}

export type DisablePushResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * 本人が通知をオフにする。全トークンを全言語の FCM トピックから外し、
 * トークンを空にして pushOptOut を立てる（許可済み端末の自動付け直しで
 * 勝手に戻らないため）。購読者ドキュメント自体は残す（入場用QRの
 * 保存内容やスタンプの進行を消さない）。再度オンにする場合は、登録
 * バナーの明示的な有効化で pushOptOut が解除され、その端末のトークンが
 * 登録される。トピック解除の失敗は握りつぶし（警告ログのみ）、オフ
 * 自体は成立させる。
 */
export async function disableEventPush(
  eventId: string,
  memberId: string,
): Promise<DisablePushResult> {
  const event = await getEvent(eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'イベントが見つかりません' };
  }
  const ref = eventRef(eventId)
    .collection(EVENT_SUBCOLLECTIONS.subscribers)
    .doc(memberId);
  const snap = await ref.get();
  const tokens = snap.exists ? subscriberTokens(snap.data()) : [];

  if (tokens.length > 0) {
    for (const locale of SUPPORTED_LOCALES) {
      try {
        await messaging.unsubscribeFromTopic(tokens, localeTopic(eventId, locale));
      } catch (error) {
        console.warn('[EVENT] 通知オフのトピック解除をスキップ:', error);
      }
    }
  }

  if (snap.exists) {
    await ref.update({
      fcmTokens: [],
      fcmToken: '',
      pushOptOut: true,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    // レコードが無い場合も、自動付け直しで戻らないようオフ状態を記録する
    await ref.set(
      {
        memberId,
        fcmTokens: [],
        fcmToken: '',
        pushOptOut: true,
        lang: event.defaultLocale,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  // オフ状態はポータルのミュート仕組みにも記録する（ポータル側の
  // 通知オン・オフ表示と揃え、自動付け直しが尊重する）。記録に
  // 失敗しても pushOptOut 側でオフは保たれるため、オフ自体は成立。
  try {
    await setPortalEventMuted(memberId, eventId, true);
  } catch (error) {
    console.warn('[EVENT] ポータルへの通知オフ記録をスキップ:', error);
  }
  return { ok: true };
}
