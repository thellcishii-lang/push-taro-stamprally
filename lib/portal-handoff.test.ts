// lib/portal-handoff.test.ts
// 共通ポータルの引き継ぎトークン検証と本人キー解決の検証。
// トークンは本家 lib/portal-handoff.ts と同じ形式でテスト側で発行する。
import crypto from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  resolvePortalMemberId,
  verifyPortalHandoffToken,
} from './portal-handoff';

const SECRET = 'test-secret-value';
const NOW = 1_800_000_000;

function mint(payload: Record<string, unknown>, secret = SECRET): string {
  const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(payloadPart)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${payloadPart}.${signature}`;
}

const VALID = { v: 1, pm: 'pm_member1', pr: 'stamprally', d: 'event1', exp: NOW + 600 };

describe('verifyPortalHandoffToken', () => {
  it('正しいトークンを検証できる', () => {
    expect(
      verifyPortalHandoffToken(mint(VALID), { secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ portalMemberId: 'pm_member1', destinationId: 'event1' });
  });

  it('失効したトークンは弾く', () => {
    expect(
      verifyPortalHandoffToken(mint({ ...VALID, exp: NOW - 1 }), {
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).toBeNull();
  });

  it('署名が違うトークンは弾く', () => {
    expect(
      verifyPortalHandoffToken(mint(VALID, 'other-secret'), {
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).toBeNull();
  });

  it('他製品向けトークンは弾く', () => {
    expect(
      verifyPortalHandoffToken(mint({ ...VALID, pr: 'hatsumode' }), {
        secret: SECRET,
        nowSeconds: NOW,
      }),
    ).toBeNull();
  });

  it('シークレット未設定では常に null', () => {
    expect(
      verifyPortalHandoffToken(mint(VALID), { secret: null, nowSeconds: NOW }),
    ).toBeNull();
  });

  it('形式外の値は null', () => {
    expect(verifyPortalHandoffToken('abc', { secret: SECRET })).toBeNull();
    expect(verifyPortalHandoffToken(null, { secret: SECRET })).toBeNull();
    expect(verifyPortalHandoffToken(123, { secret: SECRET })).toBeNull();
  });
});

describe('resolvePortalMemberId', () => {
  it('本家の解決 API をシークレット付きで呼び、本人キーを返す', async () => {
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['x-portal-secret']).toBe(SECRET);
      expect(JSON.parse(init.body as string)).toEqual({
        product: 'stamprally',
        portalMemberId: 'pm_member1',
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ memberId: 'member-1' }),
      };
    });
    await expect(
      resolvePortalMemberId('pm_member1', { secret: SECRET, fetchFn }),
    ).resolves.toBe('member-1');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('未連携（memberId: null）は null', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ memberId: null }),
    }));
    await expect(
      resolvePortalMemberId('pm_member1', { secret: SECRET, fetchFn }),
    ).resolves.toBeNull();
  });

  it('シークレット未設定では fetch を呼ばず null', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ memberId: 'member-1' }),
    }));
    await expect(
      resolvePortalMemberId('pm_member1', { secret: null, fetchFn }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
