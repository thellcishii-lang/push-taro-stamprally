// lib/member-friend-qr.ts
// 友達 QR の読み取り結果から友達コードを取り出す純粋関数。
// 画面内スキャナは、通常のカメラ向け URL 形式とコード単体の両方を受ける。
import { isMemberFriendCode } from './member-friend-code';

const URL_BASE = 'https://push-taro.invalid';

function decodePathSegment(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * 友達 QR の中身からコードを取り出す。
 * URL 形式の場合は友達 QR の着地画面を指していることと、ラリーが
 * 一致することを確認する。合わない QR は null に倒す。
 */
export function parseMemberFriendQrCode(
  value: unknown,
  eventId?: string,
): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (isMemberFriendCode(text)) return text;

  let url: URL;
  try {
    url = new URL(text, URL_BASE);
  } catch {
    return null;
  }

  const match = url.pathname.match(/^\/e\/([^/]+)\/chat\/friend\/?$/);
  if (!match) return null;
  const qrEventId = decodePathSegment(match[1]);
  if (!qrEventId) return null;
  if (eventId && qrEventId !== eventId) return null;

  const code = url.searchParams.get('code')?.trim() ?? '';
  return isMemberFriendCode(code) ? code : null;
}
