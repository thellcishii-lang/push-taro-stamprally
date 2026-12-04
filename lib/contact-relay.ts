// lib/contact-relay.ts
// 特設サイト（ポータル）のお問い合わせフォーム → 主催者へのメール中継。
//
// フォームは本家（push-taro.com）の特設サイトに置かれ、送信は本家から
// HMAC 署名付きでこのアプリの POST /api/contact-relay に届く。
// ここでは宛先解決・メール組み立て・送信オーケストレーションを持つ。
//
// 宛先はプロジェクトの主催者:
// 1. 法務ページの特商法メールアドレス（siteLegalTokusho.email）があればそれ
// 2. 無ければ主催者のアカウントメールアドレス（Firebase Auth）
// 送信はこのアプリのメール基盤（info@push-taro.com）から行い、
// Reply-To に訪問者のメールアドレスを入れる。主催者がそのまま返信すれば
// 訪問者に直接届く（返信は主催者自身のメールから出る）。
import { authAdmin, db } from './firebase-admin';
import { sendEmail } from './mailer';
import { getEvent } from './event-store';
import type { EventConfig } from './event';

export const MAX_CONTACT_VISITOR_NAME_LENGTH = 50;
export const MAX_CONTACT_SUBJECT_LENGTH = 100;
export const MAX_CONTACT_BODY_LENGTH = 5000;
export const MAX_CONTACT_SITE_NAME_LENGTH = 100;

/** プロジェクト単位のレート制限: 1時間あたりの上限件数。 */
export const CONTACT_RELAY_RATE_LIMIT_PER_HOUR = 30;
const CONTACT_RELAY_RATE_WINDOW_MS = 60 * 60 * 1000;
export const CONTACT_RELAY_LIMITS_COLLECTION = 'contactRelayLimits';

// lib/exhibitor-access.ts と同じメール形式チェック（形式＋254文字まで）。
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

export interface ContactRelayInput {
  /** 対象プロジェクト（イベント）の ID */
  eventId: string;
  /** 訪問者の名前（任意） */
  visitorName: string | null;
  /** 訪問者のメールアドレス（返信先。必須） */
  replyTo: string;
  subject: string;
  body: string;
  /** フォームが置かれた特設サイトの表示名（任意。メール識別用） */
  siteName: string | null;
}

export type ContactRelayValidation =
  | { ok: true; input: ContactRelayInput }
  | { ok: false; error: string };

/** リクエストボディの検証と正規化（純粋関数）。 */
export function validateContactRelayInput(body: unknown): ContactRelayValidation {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'リクエスト形式が不正です' };
  }
  const record = body as Record<string, unknown>;

  const eventId = typeof record.eventId === 'string' ? record.eventId.trim() : '';
  if (!eventId) return { ok: false, error: 'eventId が必要です' };

  const replyTo = typeof record.replyTo === 'string' ? record.replyTo.trim() : '';
  if (!replyTo) return { ok: false, error: 'replyTo が必要です' };
  if (replyTo.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(replyTo)) {
    return { ok: false, error: 'replyTo のメールアドレス形式が不正です' };
  }

  const subject = typeof record.subject === 'string' ? record.subject.trim() : '';
  if (!subject) return { ok: false, error: 'subject が必要です' };
  if (subject.length > MAX_CONTACT_SUBJECT_LENGTH) {
    return {
      ok: false,
      error: `subject は${MAX_CONTACT_SUBJECT_LENGTH}文字以内で指定してください`,
    };
  }

  const messageBody = typeof record.body === 'string' ? record.body.trim() : '';
  if (!messageBody) return { ok: false, error: 'body が必要です' };
  if (messageBody.length > MAX_CONTACT_BODY_LENGTH) {
    return {
      ok: false,
      error: `body は${MAX_CONTACT_BODY_LENGTH}文字以内で指定してください`,
    };
  }

  let visitorName: string | null = null;
  if (typeof record.visitorName === 'string' && record.visitorName.trim()) {
    visitorName = record.visitorName.trim();
    if (visitorName.length > MAX_CONTACT_VISITOR_NAME_LENGTH) {
      return {
        ok: false,
        error: `visitorName は${MAX_CONTACT_VISITOR_NAME_LENGTH}文字以内で指定してください`,
      };
    }
  }

  let siteName: string | null = null;
  if (typeof record.siteName === 'string' && record.siteName.trim()) {
    siteName = record.siteName.trim();
    if (siteName.length > MAX_CONTACT_SITE_NAME_LENGTH) {
      return {
        ok: false,
        error: `siteName は${MAX_CONTACT_SITE_NAME_LENGTH}文字以内で指定してください`,
      };
    }
  }

  return {
    ok: true,
    input: { eventId, visitorName, replyTo, subject, body: messageBody, siteName },
  };
}

/**
 * 宛先解決（純粋関数）: 特商法メールアドレスがあればそれを返し、
 * 無ければ null（呼び出し側がアカウントメールアドレスに倒す）。
 */
export function resolveContactDestination(
  event: Pick<EventConfig, 'siteLegalTokusho'>,
): string | null {
  const tokushoEmail = event.siteLegalTokusho?.email?.trim();
  return tokushoEmail ? tokushoEmail : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 主催者へ送るメールの件名と本文（純粋関数）。 */
export function buildContactRelayMail(args: {
  eventName: string;
  input: ContactRelayInput;
}): { subject: string; html: string } {
  const { eventName, input } = args;
  const subject = `${eventName}：${input.subject}`;
  const lines: string[] = [
    `<p>特設サイトのお問い合わせフォームから連絡が届きました。</p>`,
    `<p>プロジェクト：${escapeHtml(eventName)}</p>`,
  ];
  if (input.siteName) {
    lines.push(`<p>サイト名：${escapeHtml(input.siteName)}</p>`);
  }
  if (input.visitorName) {
    lines.push(`<p>お名前：${escapeHtml(input.visitorName)}</p>`);
  }
  lines.push(
    `<p>返信先：${escapeHtml(input.replyTo)}</p>`,
    `<p>件名：${escapeHtml(input.subject)}</p>`,
    `<hr />`,
    `<p>${escapeHtml(input.body).replace(/\n/g, '<br />')}</p>`,
    `<hr />`,
    `<p>このメールにそのまま返信すると、問い合わせた方に直接届きます。</p>`,
  );
  return { subject, html: lines.join('\n') };
}

export interface ContactRelayDeps {
  getEvent: (eventId: string) => Promise<EventConfig | null>;
  getAccountEmail: (ownerUid: string) => Promise<string | null>;
  sendMail: (args: {
    to: string;
    subject: string;
    html: string;
    replyTo?: string;
  }) => Promise<{ success: boolean; error?: string }>;
}

const defaultDeps: ContactRelayDeps = {
  getEvent,
  getAccountEmail: async (ownerUid) => {
    try {
      const user = await authAdmin.getUser(ownerUid);
      return user.email ?? null;
    } catch {
      return null;
    }
  },
  sendMail: (args) => sendEmail(args),
};

export type ContactRelayResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

/** お問い合わせの中継本体。宛先解決 → メール送信までを行う。 */
export async function relayContactMessage(
  input: ContactRelayInput,
  deps: ContactRelayDeps = defaultDeps,
): Promise<ContactRelayResult> {
  const event = await deps.getEvent(input.eventId);
  if (!event) {
    return { ok: false, status: 404, error: 'プロジェクトが見つかりません' };
  }

  const destination =
    resolveContactDestination(event) ?? (await deps.getAccountEmail(event.ownerUid));
  if (!destination) {
    return {
      ok: false,
      status: 502,
      error: '主催者のメールアドレスが取得できませんでした',
    };
  }

  const mail = buildContactRelayMail({ eventName: event.name, input });
  const result = await deps.sendMail({
    to: destination,
    subject: mail.subject,
    html: mail.html,
    replyTo: input.replyTo,
  });
  if (!result.success) {
    return {
      ok: false,
      status: 502,
      error: result.error ?? 'メール送信に失敗しました',
    };
  }
  return { ok: true };
}

/**
 * プロジェクト単位のレート制限（1時間あたり CONTACT_RELAY_RATE_LIMIT_PER_HOUR 件）。
 * lib/rate-limit.ts は呼び出し元 IP で数えるが、ここでは呼び出し元が本家に
 * 一本化されるため、プロジェクト ID で数える。超過時は再試行までの秒数を
 * 返し、問題なければ null を返す。Firestore 障害時は fail-closed で 60。
 */
export async function enforceContactRelayRateLimit(
  eventId: string,
): Promise<number | null> {
  const ref = db.collection(CONTACT_RELAY_LIMITS_COLLECTION).doc(eventId);
  try {
    return await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const now = Date.now();
      const data = snapshot.data();
      const resetAt = data?.resetAt?.toMillis?.() || 0;

      if (!snapshot.exists || resetAt <= now) {
        transaction.set(ref, {
          count: 1,
          resetAt: new Date(now + CONTACT_RELAY_RATE_WINDOW_MS),
          updatedAt: new Date(now),
        });
        return null;
      }

      if (Number(data?.count || 0) >= CONTACT_RELAY_RATE_LIMIT_PER_HOUR) {
        return Math.max(1, Math.ceil((resetAt - now) / 1000));
      }

      transaction.update(ref, {
        count: Number(data?.count || 0) + 1,
        updatedAt: new Date(now),
      });
      return null;
    });
  } catch (error) {
    console.error(
      '[contact-relay] レート制限チェックに失敗したためリクエストを拒否します:',
      error,
    );
    return 60;
  }
}
