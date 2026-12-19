// app/api/authenticator/recover/route.ts
/**
 * 機種変更・端末故障時の引き継ぎ（復旧ID＋6桁コード）
 *
 * 参照元: components/VisitorAuthenticatorLink.tsx
 *
 * 流れ:
 *   1. 新端末の ID トークン（端末認証の uid / memberId）を本人キーとして受ける
 *   2. 復旧IDの連携ドキュメントを引き、コードを検証する
 *      （試行制限・リプレイ防止は lib/authenticator 側）
 *   3. 旧端末の本人データを新端末へ付け替え（移動。旧側は削除）、
 *      連携ドキュメントの所有者も新端末へ移す
 * エラーメッセージは「復旧IDが無いのか、コードが違うのか」を
 * 区別しない形にそろえる（総当たりへの情報漏れを避ける）。本家と同じ方式。
 *
 * ポータル連携（共通ポータルで1回連携すれば全製品が対象）:
 *   この製品の連携ドキュメントが無い（not_found）場合だけ、ポータルの
 *   復旧ID＋コードでも検証する。通ればポータル側が返した旧本人キーの
 *   データを新端末へ付け替える（viaPortal: true）。コード違い・リプレイ・
 *   ロックなど、この製品側で判定が付いた場合はポータルへは回さない
 *   （試行制限の二重カウントと情報漏れを避けるため）。ポータルの確認に
 *   失敗した場合は従来どおり一般エラーに倒す。
 */
import { NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import {
  findActiveLinkByUid,
  getVerifiedIdentity,
  normalizeRecoveryId,
  retargetLink,
  transferMemberData,
  verifyRecoveryCode,
} from '@/lib/authenticator';
import { verifyPortalRecovery } from '@/lib/portal-authenticator-client';
import { isValidRecoveryId } from '@/lib/totp';
import { memberIdForDevice } from '@/lib/event-coupon';

export const dynamic = 'force-dynamic';

const GENERIC_ERROR = '復旧IDまたはコードが正しくありません';
const LOCKED_ERROR = '試行回数が上限に達しました。しばらく待ってから再度お試しください';

export async function POST(request: Request) {
  const retryAfter = await enforceRateLimit(request, 'authenticator-recover', 10, 60 * 1000);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: 'しばらく待ってから再度お試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  try {
    const identity = await getVerifiedIdentity(request);
    if (!identity) {
      return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const recoveryIdInput = typeof body?.recoveryId === 'string' ? body.recoveryId : '';
    const code = typeof body?.code === 'string' ? body.code : '';

    if (!isValidRecoveryId(recoveryIdInput) || !/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      return NextResponse.json({ error: GENERIC_ERROR }, { status: 400 });
    }
    const recoveryId = normalizeRecoveryId(recoveryIdInput);

    // この端末に別の連携が既に有効なら、引き継ぎで混ざるのを避けて止める
    const ownActive = await findActiveLinkByUid(identity.uid);
    if (ownActive && ownActive.recoveryId !== recoveryId) {
      return NextResponse.json(
        { error: 'この端末は既に別の連携が有効になっています' },
        { status: 400 },
      );
    }

    const { result, link } = await verifyRecoveryCode(recoveryId, code);
    if (!result.ok || !link) {
      if (!result.ok && result.reason === 'locked') {
        return NextResponse.json({ error: LOCKED_ERROR }, { status: 429 });
      }
      // この製品の連携が無い場合だけ、ポータルの復旧IDでも引き継げるか試す
      if (!result.ok && result.reason === 'not_found') {
        const portal = await verifyPortalRecovery(recoveryId, code, identity.memberId);
        if (portal && !portal.ok && portal.locked) {
          return NextResponse.json({ error: LOCKED_ERROR }, { status: 429 });
        }
        if (portal?.ok && portal.identityKey) {
          if (portal.identityKey === identity.memberId) {
            return NextResponse.json({ alreadyCurrent: true, eventCount: 0, viaPortal: true });
          }
          const { transferredEventIds } = await transferMemberData(
            { uid: '', memberId: portal.identityKey },
            identity,
          );
          return NextResponse.json({
            alreadyCurrent: false,
            eventCount: transferredEventIds.length,
            viaPortal: true,
          });
        }
      }
      return NextResponse.json({ error: GENERIC_ERROR }, { status: 400 });
    }

    // 同じ端末での確認だった場合は付け替え不要
    if (link.customerUid === identity.uid) {
      return NextResponse.json({ alreadyCurrent: true, eventCount: 0 });
    }

    // 旧端末の本人キー: 確定時に記録した補助キーを優先し、欠けていれば
    // 旧端末の uid から再導出する（memberId は uid の決定的なハッシュ）。
    const oldMemberId = link.memberId || memberIdForDevice(link.customerUid);
    const { transferredEventIds } = await transferMemberData(
      { uid: link.customerUid, memberId: oldMemberId },
      identity,
    );
    await retargetLink(link, identity);

    return NextResponse.json({
      alreadyCurrent: false,
      eventCount: transferredEventIds.length,
    });
  } catch (error: any) {
    console.error('[authenticator-recover] エラー:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
