// lib/totp.test.ts
// TOTP / HOTP の RFC テストベクタと、復旧IDの正規化を確認する。
import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  formatRecoveryId,
  generateRecoveryId,
  generateTotpSecret,
  hotp,
  isValidRecoveryId,
  matchTotpStep,
  normalizeRecoveryId,
  totp,
} from './totp';

// RFC 4226 / 6238 の共用シークレット（ASCII '12345678901234567890'）
const RFC_SECRET_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('base32', () => {
  it('RFC 4648 のベクタで往復する', () => {
    expect(base32Encode(Buffer.from('12345678901234567890', 'ascii'))).toBe(
      RFC_SECRET_BASE32,
    );
    expect(base32Decode(RFC_SECRET_BASE32).toString('ascii')).toBe('12345678901234567890');
    expect(base32Decode('gezdgnbvgy3tqojqgezdgnbvgy3tqojq').toString('ascii')).toBe(
      '12345678901234567890',
    );
  });
});

describe('hotp / totp（RFC テストベクタ）', () => {
  it('HOTP: カウンタ 0..9 が RFC 4226 の値になる', () => {
    const secret = base32Decode(RFC_SECRET_BASE32);
    const expected = [
      '755224', '287082', '359152', '969429', '338314',
      '254676', '287922', '162583', '399871', '520489',
    ];
    expected.forEach((code, counter) => {
      expect(hotp(secret, counter)).toBe(code);
    });
  });

  it('TOTP: RFC 6238（SHA1）の時刻で期待値になる', () => {
    expect(totp(RFC_SECRET_BASE32, 59_000)).toBe('287082');
    expect(totp(RFC_SECRET_BASE32, 1_111_111_109_000)).toBe('081804');
    expect(totp(RFC_SECRET_BASE32, 1_234_567_890_000)).toBe('005924');
  });

  it('generateTotpSecret は Base32（パディング無し）を返す', () => {
    const seed = generateTotpSecret();
    expect(seed).toMatch(/^[A-Z2-7]+$/);
    expect(base32Decode(seed).length).toBe(20);
  });
});

describe('matchTotpStep', () => {
  const now = 1_700_000_000_000;

  it('現在のステップのコードに一致し、ステップ番号を返す', () => {
    const code = totp(RFC_SECRET_BASE32, now);
    const step = matchTotpStep(RFC_SECRET_BASE32, code, now);
    expect(step).toBe(Math.floor(now / 1000 / 30));
  });

  it('前後1ステップまで許容し、それ以外は null', () => {
    const stepNow = Math.floor(now / 1000 / 30);
    const prevCode = hotp(base32Decode(RFC_SECRET_BASE32), stepNow - 1);
    const nextCode = hotp(base32Decode(RFC_SECRET_BASE32), stepNow + 1);
    const farCode = hotp(base32Decode(RFC_SECRET_BASE32), stepNow + 3);
    expect(matchTotpStep(RFC_SECRET_BASE32, prevCode, now)).toBe(stepNow - 1);
    expect(matchTotpStep(RFC_SECRET_BASE32, nextCode, now)).toBe(stepNow + 1);
    expect(matchTotpStep(RFC_SECRET_BASE32, farCode, now)).toBeNull();
  });

  it('6桁でない入力は null', () => {
    expect(matchTotpStep(RFC_SECRET_BASE32, '12345', now)).toBeNull();
    expect(matchTotpStep(RFC_SECRET_BASE32, 'abcdef', now)).toBeNull();
    expect(matchTotpStep(RFC_SECRET_BASE32, '', now)).toBeNull();
  });
});

describe('復旧ID', () => {
  it('generateRecoveryId は Crockford Base32 の10文字', () => {
    const id = generateRecoveryId();
    expect(id).toHaveLength(10);
    expect(id).toMatch(/^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{10}$/);
  });

  it('formatRecoveryId は 5文字-5文字にする', () => {
    expect(formatRecoveryId('8KQ3Z9W4MD')).toBe('8KQ3Z-9W4MD');
    expect(formatRecoveryId('8kq3z-9w4md')).toBe('8KQ3Z-9W4MD');
  });

  it('normalizeRecoveryId は紛らわしい文字を読み替える', () => {
    expect(normalizeRecoveryId('8kq3z-9w4md')).toBe('8KQ3Z9W4MD');
    expect(normalizeRecoveryId('ILOU')).toBe('110V');
    expect(normalizeRecoveryId(' 8KQ3Z 9W4MD ')).toBe('8KQ3Z9W4MD');
  });

  it('isValidRecoveryId は長さと文字種を検証する', () => {
    expect(isValidRecoveryId('8KQ3Z-9W4MD')).toBe(true);
    expect(isValidRecoveryId('8KQ3Z9W4M')).toBe(false);
    expect(isValidRecoveryId('8KQ3Z9W4MI')).toBe(true); // I は 1 に読み替えて有効
    expect(isValidRecoveryId('')).toBe(false);
  });
});

describe('buildOtpAuthUri', () => {
  it('issuer とアカウント（復旧ID）とシードを含む', () => {
    const uri = buildOtpAuthUri({
      issuer: 'Push-taro',
      account: '8KQ3Z-9W4MD',
      secretBase32: RFC_SECRET_BASE32,
    });
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
    expect(uri).toContain(`secret=${RFC_SECRET_BASE32}`);
    expect(uri).toContain('issuer=Push-taro');
    expect(uri).toContain(encodeURIComponent('8KQ3Z-9W4MD'));
  });
});
