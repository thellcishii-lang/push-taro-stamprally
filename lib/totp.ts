// lib/totp.ts
/**
 * TOTP（RFC 6238）/ HOTP（RFC 4226）の最小実装と、Authenticator 連携用の
 * 復旧ID・otpauth URI の生成。
 *
 * 依存を増やさず Node の crypto だけで実装する。
 * 参照元: lib/authenticator.ts、lib/totp.test.ts
 * 本家（Push-taro本体）の lib/totp.ts と同一実装（引き継ぎ連携の方式を全製品で揃える）。
 */
import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Base32（RFC 4648）
// ---------------------------------------------------------------------------

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  while (output.length % 8 !== 0) output += '=';
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/, '').replace(/[\s-]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`Base32 として不正な文字です: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// ---------------------------------------------------------------------------
// HOTP / TOTP
// ---------------------------------------------------------------------------

export const TOTP_STEP_SEC = 30;
export const TOTP_DIGITS = 6;

/** 新しい TOTP シード（Base32、パディング無し）を生成する */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20)).replace(/=+$/, '');
}

export function hotp(secret: Buffer, counter: number, digits: number = TOTP_DIGITS): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', secret).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SEC);
}

export function totp(secretBase32: string, nowMs: number): string {
  return hotp(base32Decode(secretBase32), totpStep(nowMs));
}

/**
 * コードを検証する。前後 windowSteps ステップまで許容する。
 * 一致したステップ番号を返し、一致しなければ null。
 * lastUsedStep より新しいステップだけを有効とする（リプレイ防止は呼び出し側で
 * 戻り値と lastUsedStep を比較して行う）。
 */
export function matchTotpStep(
  secretBase32: string,
  code: string,
  nowMs: number,
  windowSteps: number = 1
): number | null {
  const normalized = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(normalized)) return null;
  const secret = base32Decode(secretBase32);
  const current = totpStep(nowMs);
  const codeBuffer = Buffer.from(normalized);
  for (let step = current + windowSteps; step >= current - windowSteps; step--) {
    if (step < 0) continue;
    const candidate = Buffer.from(hotp(secret, step));
    if (candidate.length === codeBuffer.length && crypto.timingSafeEqual(candidate, codeBuffer)) {
      return step;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// otpauth URI
// ---------------------------------------------------------------------------

/**
 * Google Authenticator 等に読み取らせる otpauth URI を組み立てる。
 * アカウントラベルには復旧ID（表示形式）をそのまま入れる。
 * これにより Authenticator の一覧で「Push-taro / 復旧ID」の行に
 * コードと復旧IDが並び、引き継ぎ時に見る場所が1か所で済む。
 */
export function buildOtpAuthUri(params: {
  issuer: string;
  account: string;
  secretBase32: string;
}): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.account)}`;
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SEC),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

// ---------------------------------------------------------------------------
// 復旧ID
// ---------------------------------------------------------------------------

/**
 * 復旧ID: Crockford Base32（I / L / O / U を除外し、0/O・1/I の混同を避ける）
 * 10文字 = 50bit。試行制限と併用する前提で十分な推測困難さを持つ。
 * 表示形式は 5文字-5文字（例: 8KQ3Z-9W4MD）。
 */
const RECOVERY_ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_ID_LENGTH = 10;

export function generateRecoveryId(): string {
  const bytes = crypto.randomBytes(RECOVERY_ID_LENGTH);
  let id = '';
  for (const byte of bytes) {
    id += RECOVERY_ID_ALPHABET[byte % RECOVERY_ID_ALPHABET.length];
  }
  return id;
}

export function formatRecoveryId(rawId: string): string {
  const raw = normalizeRecoveryId(rawId);
  if (raw.length !== RECOVERY_ID_LENGTH) return rawId;
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

/** 入力された復旧IDを、保存形式（大文字・記号なし10文字）に正規化する */
export function normalizeRecoveryId(input: string): string {
  return String(input || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    // 紛らわしい文字の読み替え（Crockford の慣例）
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');
}

export function isValidRecoveryId(input: string): boolean {
  const raw = normalizeRecoveryId(input);
  return raw.length === RECOVERY_ID_LENGTH && [...raw].every((c) => RECOVERY_ID_ALPHABET.includes(c));
}
