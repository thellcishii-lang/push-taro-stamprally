// lib/event-auth.ts
// EVENT の API 用認証ヘルパー。
// 既存の店舗向け API（coupon-history 等）と同じ方式:
// Authorization: Bearer <Firebase IDトークン> を検証して uid を返す。
import { authAdmin, db } from './firebase-admin';
import { exhibitorSessionUid } from './exhibitor-access';

export async function getUidFromRequest(
  request: Request,
): Promise<string | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    return decoded.uid;
  } catch {
    return null;
  }
}

/** 出店者セッション（カスタムトークン）のクレームから復元した所属。 */
export interface ExhibitorSession {
  eventId: string;
  exhibitorId: string;
}

export interface RequestAuth {
  uid: string;
  /** 出店者セッションなら所属イベントと出店者 ID。通常ログインは null。 */
  exhibitor: ExhibitorSession | null;
}

/**
 * ID トークンを検証し、uid と出店者セッション情報を返す。
 * 出店者セッションは、ログイン API が発行したカスタムトークン由来のものだけを
 * 認める：role クレームが 'exhibitor' で、eventId / exhibitorId クレームと
 * 合成 uid が一致する場合に限る（自称クレームだけでは通さない）。
 */
export async function getRequestAuth(
  request: Request,
): Promise<RequestAuth | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    const decoded = await authAdmin.verifyIdToken(authHeader.slice(7));
    const claims = decoded as unknown as Record<string, unknown>;
    let exhibitor: ExhibitorSession | null = null;
    const claimEventId = claims.eventId;
    const claimExhibitorId = claims.exhibitorId;
    if (
      claims.role === 'exhibitor' &&
      typeof claimEventId === 'string' &&
      typeof claimExhibitorId === 'string' &&
      decoded.uid === exhibitorSessionUid(claimEventId, claimExhibitorId)
    ) {
      exhibitor = { eventId: claimEventId, exhibitorId: claimExhibitorId };
    }
    return { uid: decoded.uid, exhibitor };
  } catch {
    return null;
  }
}

import { NextResponse } from 'next/server';
import { EventConfig } from './event';
import { getEvent } from './event-store';
import { getExhibitor, type EventExhibitor } from './event-coupon';
import { findOrganizerByOwnerUid, shouldBlockForPasswordChange } from './organizers';
import {
  consumeAiEditQuota,
  findAiEditKeyEvent,
  verifyAiEditKey,
} from './event-ai-edit';
import {
  consumeExhibitorAiKeyQuota,
  findExhibitorAiKey,
} from './exhibitor-ai-key';

/**
 * 初回パスワード変更ゲート。
 * 契約者レコードがあり mustChangePassword が立っている間は、
 * 変更系 API を 403 で止める。契約者レコードが無いユーザー
 * （運営アカウント、手動作成のアカウント）は対象外。
 * ブロックすべき場合は NextResponse を、そうでなければ null を返す。
 */
export async function passwordChangeBlock(
  uid: string,
): Promise<NextResponse | null> {
  const organizer = await findOrganizerByOwnerUid(uid);
  if (!shouldBlockForPasswordChange(organizer)) return null;
  return NextResponse.json(
    { error: 'パスワード変更が必要です' },
    { status: 403 },
  );
}

/**
 * 主催者本人のイベントだけを対象にする API 用ガード。
 * 認証なし=401、イベントなし=404、他人のイベント=403 を返す。
 * 本人確認のあと、初回パスワード変更が未完了なら 403 で止める。
 */
export async function requireEventOwner(
  request: Request,
  eventId: string,
): Promise<
  | { uid: string; event: EventConfig }
  | { error: NextResponse }
> {
  const uid = await getUidFromRequest(request);
  if (!uid) {
    return { error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }) };
  }
  const event = await getEvent(eventId);
  if (!event) {
    return { error: NextResponse.json({ error: 'イベントが見つかりません' }, { status: 404 }) };
  }
  if (event.ownerUid !== uid) {
    return { error: NextResponse.json({ error: '権限がありません' }, { status: 403 }) };
  }
  const block = await passwordChangeBlock(uid);
  if (block) return { error: block };
  return { uid, event };
}

/**
 * 参加店セッションだけを対象にする API 用ガード（スタンプ・無料クーポン等、
 * 店だけが行う操作用）。
 * 認証なし=401、プロジェクトなし=404、主催者（所有者）=403
 * （主催者は店の操作を行わない）、それ以外の第三者=403 を返す。
 */
export async function requireEventExhibitor(
  request: Request,
  eventId: string,
): Promise<
  | { exhibitor: EventExhibitor; event: EventConfig }
  | { error: NextResponse }
> {
  const auth = await getRequestAuth(request);
  if (!auth) {
    return {
      error: NextResponse.json({ error: '認証が必要です' }, { status: 401 }),
    };
  }
  const event = await getEvent(eventId);
  if (!event) {
    return {
      error: NextResponse.json(
        { error: 'プロジェクトが見つかりません' },
        { status: 404 },
      ),
    };
  }
  if (auth.exhibitor && auth.exhibitor.eventId === eventId) {
    const exhibitor = await getExhibitor(eventId, auth.exhibitor.exhibitorId);
    if (exhibitor) return { exhibitor, event };
  }
  if (event.ownerUid === auth.uid) {
    return {
      error: NextResponse.json(
        { error: 'この操作は参加店だけが行えます' },
        { status: 403 },
      ),
    };
  }
  return {
    error: NextResponse.json(
      { error: 'このプロジェクトの参加店として登録されていません' },
      { status: 403 },
    ),
  };
}

/**
 * AI編集キー版のガード（/api/ai/v1/... 用）。
 * ヘッダ X-AI-Key をプロジェクトの aiEditKeys と照合する。キーは発行した
 * 主催者のプロジェクトにだけ効く（キーの置き場所がプロジェクト配下なので、
 * 他のプロジェクトのキーでは構造的に通らない）。
 * - プロジェクトなし=404、キーなし・不一致・失効済み=401
 * - 契約直後の初回パスワード変更が未完了なら 403
 *   （主催者の契約者レコードで判定する。requireEventOwner と同じゲート）
 * - キー単位のレート制限（lib/event-ai-edit.ts）を超えたら 429
 * エラーメッセージは、AI が読み直して主催者に伝えられるよう文章で返す。
 */
export async function requireAiEditKey(
  request: Request,
  eventId: string,
): Promise<
  | { keyId: string; keyLabel: string; event: EventConfig }
  | { error: NextResponse }
> {
  const event = await getEvent(eventId);
  if (!event) {
    return {
      error: NextResponse.json(
        { error: 'プロジェクトが見つかりません。プロジェクトIDを確認してください。' },
        { status: 404 },
      ),
    };
  }
  const presented = request.headers.get('X-AI-Key');
  const verified = await verifyAiEditKey(db, eventId, presented);
  if (!verified) {
    return {
      error: NextResponse.json(
        {
          error:
            'AI編集キーが正しくありません。キーが失効している可能性があるため、主催者に管理画面でキーの状態を確認してもらってください。',
        },
        { status: 401 },
      ),
    };
  }
  const block = await passwordChangeBlock(event.ownerUid);
  if (block) return { error: block };
  const quota = await consumeAiEditQuota(db, eventId, verified.keyId);
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return { keyId: verified.keyId, keyLabel: verified.label, event };
}

/**
 * AI編集キーの発見版ガード（GET /api/ai/v1/events 用）。
 * パスにプロジェクトIDを含めず、キー単体から所属プロジェクトを特定する
 * （lib/event-ai-edit.ts の findAiEditKeyEvent）。主催者はプロジェクトIDを
 * 知らないのが普通なので、AI はまずここで自分のプロジェクトを引く。
 * - キーなし・不一致・失効済み=401、プロジェクトなし=404
 * - 初回パスワード変更ゲートとキー単位レート制限は requireAiEditKey と同じ
 */
export async function requireAiEditKeyDiscovery(
  request: Request,
): Promise<
  | { keyId: string; keyLabel: string; event: EventConfig }
  | { error: NextResponse }
> {
  const presented = request.headers.get('X-AI-Key');
  const resolved = await findAiEditKeyEvent(db, presented);
  if (!resolved) {
    return {
      error: NextResponse.json(
        {
          error:
            'AI編集キーが正しくありません。キーが失効している可能性があるため、主催者に管理画面でキーの状態を確認してもらってください。',
        },
        { status: 401 },
      ),
    };
  }
  const event = await getEvent(resolved.eventId);
  if (!event) {
    return {
      error: NextResponse.json(
        { error: 'プロジェクトが見つかりません。' },
        { status: 404 },
      ),
    };
  }
  const block = await passwordChangeBlock(event.ownerUid);
  if (block) return { error: block };
  const quota = await consumeAiEditQuota(db, resolved.eventId, resolved.keyId);
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return { keyId: resolved.keyId, keyLabel: resolved.label, event };
}

/**
 * 参加店・協賛の自分専用キー版のガード（/api/ai/v1/me/... 用）。
 * パスにプロジェクトID・参加店IDを含めず、キー単体から所属を特定する
 * （lib/exhibitor-ai-key.ts の findExhibitorAiKey）。キーが指す
 * 本人のレコードだけが対象になり、他店やプロジェクト設定には
 * 構造的に触れない。
 * - キーなし・不一致・失効済み=401、本人が削除済み=401
 * - レート制限（主催者キーと同じ上限）を超えたら 429
 * 主催者の初回パスワード変更ゲートは、自分専用キーには適用しない
 * （キーは主催者ではなく本人の権限で動くため）。
 * 主催者のAI編集キーは exhibitorAiKeys に無いためここでは通らない。
 */
export async function requireExhibitorAiKey(
  request: Request,
): Promise<
  | {
      keyId: string;
      keyLabel: string;
      eventId: string;
      event: EventConfig;
      exhibitor: EventExhibitor;
    }
  | { error: NextResponse }
> {
  const presented = request.headers.get('X-AI-Key');
  const resolved = await findExhibitorAiKey(db, presented);
  if (!resolved) {
    return {
      error: NextResponse.json(
        {
          error:
            'キーが正しくありません。キーが失効している可能性があるため、店舗専用ページのAI連携でキーの状態を確認してください。',
        },
        { status: 401 },
      ),
    };
  }
  const event = await getEvent(resolved.eventId);
  const exhibitor = event
    ? await getExhibitor(resolved.eventId, resolved.exhibitorId)
    : null;
  if (!event || !exhibitor) {
    return {
      error: NextResponse.json(
        {
          error:
            'このキーの参加店・協賛が見つかりません。店舗専用ページのAI連携でキーを発行し直してください。',
        },
        { status: 401 },
      ),
    };
  }
  const quota = await consumeExhibitorAiKeyQuota(
    db,
    resolved.eventId,
    resolved.keyId,
  );
  if (!quota.allowed) {
    return {
      error: NextResponse.json(
        {
          error: `利用回数の上限に達しました。${quota.retryAfterSeconds}秒ほど待ってから再試行してください。`,
          retryAfterSeconds: quota.retryAfterSeconds,
        },
        { status: 429 },
      ),
    };
  }
  return {
    keyId: resolved.keyId,
    keyLabel: resolved.label,
    eventId: resolved.eventId,
    event,
    exhibitor,
  };
}
