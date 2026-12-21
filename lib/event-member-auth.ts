// lib/event-member-auth.ts
// 参加者（参加者）本人の API が、ID トークンから memberId を導く共通処理。
//
// 本人キーは契約の認証方式（organizers.smsAuthEnabled、データのみの
// スイッチ）で切り替わる:
// - SMSオン: 従来どおり電話番号がキー。memberId = 電話番号のハッシュ。
// - SMSオフ（既定）: 端末がキー。参加者は匿名認証でサインインし、
//   その uid（端末に保持される識別子）のハッシュが memberId になる。
//   電話番号は一切集めない。
// 方式はイベントの所有者の契約レコードから解決する。イベントが引けない
// 場合は従来方式（SMSオン側の文言・導出）に倒し、従来の応答を保つ。
import { NextResponse } from 'next/server';
import { authAdmin } from './firebase-admin';
import type { EventConfig } from './event';
import { getEvent } from './event-store';
import { findOrganizerByOwnerUid } from './organizers';
import { memberIdForDevice, memberIdForPhone } from './event-coupon';
import { getMemberAlias } from './member-alias';

/** ID トークンのクレームのうち本人キー導出に使う部分。 */
export interface MemberTokenClaims {
  uid?: unknown;
  phone_number?: unknown;
}

/**
 * トークンのクレームと契約の認証方式から memberId を導く（純粋関数）。
 * 方式に合う本人キーがクレームに無ければ null（= 認証エラー扱い）。
 */
export function resolveMemberIdFromClaims(
  claims: MemberTokenClaims,
  smsAuthEnabled: boolean,
): string | null {
  if (smsAuthEnabled) {
    return typeof claims.phone_number === 'string' && claims.phone_number
      ? memberIdForPhone(claims.phone_number)
      : null;
  }
  return typeof claims.uid === 'string' && claims.uid
    ? memberIdForDevice(claims.uid)
    : null;
}

/** イベントの所有者の契約が SMS 認証を使うかどうか。契約が無ければオフ。 */
export async function getEventSmsAuthEnabled(
  event: Pick<EventConfig, 'ownerUid'>,
): Promise<boolean> {
  const organizer = await findOrganizerByOwnerUid(event.ownerUid);
  return organizer?.smsAuthEnabled === true;
}

/**
 * リクエストの ID トークンから、別名付け前の本人キーを引く。
 * ポータル引き継ぎで別名を付ける側だけが使う。文言は方式で
 * 出し分ける（SMSオン時は従来文言のまま）。
 */
export async function baseMemberIdFromRequest(
  request: Request,
  eventId: string,
): Promise<{ memberId: string; smsEnabled: boolean } | { error: NextResponse }> {
  const event = await getEvent(eventId);
  const smsEnabled = event ? await getEventSmsAuthEnabled(event) : true;
  const requiredMessage = smsEnabled ? '電話番号認証が必要です' : '認証が必要です';
  const expiredMessage = smsEnabled
    ? '電話番号認証の有効期限が切れています'
    : '認証の有効期限が切れています';

  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return {
      error: NextResponse.json({ error: requiredMessage }, { status: 401 }),
    };
  }
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    const memberId = resolveMemberIdFromClaims(decoded, smsEnabled);
    if (!memberId) {
      return {
        error: NextResponse.json({ error: requiredMessage }, { status: 401 }),
      };
    }
    return { memberId, smsEnabled };
  } catch {
    return {
      error: NextResponse.json({ error: expiredMessage }, { status: 401 }),
    };
  }
}

/**
 * リクエストの ID トークンから memberId を引く。引けなければ
 * エラーレスポンスを返す（各 member 系 API の従来の作法と同じ形）。
 * ポータル引き継ぎで別名が付いた端末キーは、本人の memberId として
 * 扱う（lib/member-alias.ts）。別名は端末キーの付け替えのため、
 * 電話番号キーの SMS 方式では適用しない。別名の確認に失敗した
 * ときは端末キーそのままで進める（画面を止めない）。
 */
export async function memberIdFromRequest(
  request: Request,
  eventId: string,
): Promise<{ memberId: string } | { error: NextResponse }> {
  const base = await baseMemberIdFromRequest(request, eventId);
  if ('error' in base) return base;
  if (base.smsEnabled) return { memberId: base.memberId };
  try {
    const alias = await getMemberAlias(base.memberId);
    if (alias) return { memberId: alias };
  } catch (error) {
    console.warn('[member-alias] 別名の確認に失敗:', error);
  }
  return { memberId: base.memberId };
}

/**
 * 端末認証の本人キー（device memberId）をリクエストから引く。
 * プロジェクトをまたぐ本人キー（参加者同士のチャット・友達・
 * ポータル）用で、契約の認証方式（SMS）には依存しない。
 * ポータルの本人確認（lib/portal.ts の resolvePortalMember）と同じ
 * 導出で、SMS 認証のトークンからはプロジェクト側の本人キー
 * （電話番号ハッシュ）とは別の値になるため、SMS プロジェクトでは
 * 参加登録の照合で弾かれ、友達・参加者同士チャットは使えない
 * （ポータルと同じ扱い）。
 */
export async function deviceMemberIdFromRequest(
  request: Request,
): Promise<{ memberId: string } | { error: NextResponse }> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    const baseMemberId = resolveMemberIdFromClaims(decoded, false);
    if (!baseMemberId) {
      return {
        error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
      };
    }
    // ポータル引き継ぎで別名が付いた端末は、本人の memberId として扱う
    const memberId =
      (await getMemberAlias(baseMemberId).catch(() => null)) ?? baseMemberId;
    return { memberId };
  } catch {
    return {
      error: NextResponse.json(
        { error: '認証の有効期限が切れています' },
        { status: 401 },
      ),
    };
  }
}
