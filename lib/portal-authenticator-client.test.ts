// lib/portal-authenticator-client.test.ts
// 共通ポータルの Authenticator 連携クライアント:
// - 応答の読み取り（純粋関数）
// - シークレット未設定・通信失敗・想定外応答では null に倒す（従来動作）
import { describe, expect, it, vi } from 'vitest';

vi.mock('./firebase-admin', () => ({
  db: {},
  authAdmin: {},
}));

import {
  PORTAL_AUTHENTICATOR_COVERAGE_URL,
  PORTAL_AUTHENTICATOR_VERIFY_RECOVERY_URL,
  buildPortalCoverageBody,
  buildPortalRecoveryBody,
  fetchPortalCoverage,
  parsePortalCoverageResponse,
  parsePortalRecoveryResponse,
  verifyPortalRecovery,
} from './portal-authenticator-client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('buildPortalCoverageBody / buildPortalRecoveryBody', () => {
  it('製品IDと本人キーを送る', () => {
    expect(buildPortalCoverageBody('member-1')).toEqual({
      product: 'stamprally',
      identityKey: 'member-1',
    });
  });

  it('復旧検証は新本人キーを添える', () => {
    expect(buildPortalRecoveryBody('8KQ3Z9W4MD', '123456', 'member-new')).toEqual({
      product: 'stamprally',
      recoveryId: '8KQ3Z9W4MD',
      code: '123456',
      newIdentityKey: 'member-new',
    });
  });
});

describe('parsePortalCoverageResponse', () => {
  it('200 + success:true をカバレッジに寄せる', () => {
    expect(
      parsePortalCoverageResponse(200, {
        success: true,
        portalLinked: true,
        authenticatorLinked: true,
        recoveryId: '8KQ3Z-9W4MD',
      }),
    ).toEqual({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z-9W4MD',
    });
  });

  it('連携なしは false / null に寄せる', () => {
    expect(
      parsePortalCoverageResponse(200, {
        success: true,
        portalLinked: false,
        authenticatorLinked: false,
        recoveryId: null,
      }),
    ).toEqual({ portalLinked: false, authenticatorLinked: false, recoveryId: null });
  });

  it('200 以外・success でない・壊れた応答は null', () => {
    expect(parsePortalCoverageResponse(401, { success: false })).toBeNull();
    expect(parsePortalCoverageResponse(500, null)).toBeNull();
    expect(parsePortalCoverageResponse(200, { success: false })).toBeNull();
    expect(parsePortalCoverageResponse(200, 'text')).toBeNull();
    expect(parsePortalCoverageResponse(200, null)).toBeNull();
  });
});

describe('parsePortalRecoveryResponse', () => {
  it('200 + success:true は旧本人キーを返す', () => {
    expect(
      parsePortalRecoveryResponse(200, { success: true, identityKey: 'member-old', rebound: true }),
    ).toEqual({ ok: true, identityKey: 'member-old', rebound: true });
  });

  it('identityKey が無ければ null（製品側は一般エラーに倒す）', () => {
    expect(
      parsePortalRecoveryResponse(200, { success: true, identityKey: null, rebound: false }),
    ).toEqual({ ok: true, identityKey: null, rebound: false });
  });

  it('429 はロック、400 は一般の失敗として区別する', () => {
    expect(parsePortalRecoveryResponse(429, { success: false })).toEqual({
      ok: false,
      locked: true,
    });
    expect(parsePortalRecoveryResponse(400, { success: false })).toEqual({
      ok: false,
      locked: false,
    });
  });

  it('401/500/壊れた応答は null（確認できなかった）', () => {
    expect(parsePortalRecoveryResponse(401, { success: false })).toBeNull();
    expect(parsePortalRecoveryResponse(500, null)).toBeNull();
    expect(parsePortalRecoveryResponse(200, { success: false })).toBeNull();
    expect(parsePortalRecoveryResponse(200, null)).toBeNull();
  });
});

describe('fetchPortalCoverage', () => {
  it('シークレット未設定なら通信せず null', async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, { success: true }));
    await expect(
      fetchPortalCoverage('member-1', { secret: null, fetchFn }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('x-portal-secret 付きで coverage へ POST する', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(200, {
        success: true,
        portalLinked: true,
        authenticatorLinked: true,
        recoveryId: '8KQ3Z-9W4MD',
      }),
    );
    await expect(
      fetchPortalCoverage('member-1', { secret: 'test-secret', fetchFn }),
    ).resolves.toEqual({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z-9W4MD',
    });
    expect(fetchFn).toHaveBeenCalledWith(
      PORTAL_AUTHENTICATOR_COVERAGE_URL,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-portal-secret': 'test-secret' }),
        body: JSON.stringify({ product: 'stamprally', identityKey: 'member-1' }),
      }),
    );
  });

  it('通信失敗は null に倒す（例外を投げない）', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('network down');
    });
    await expect(
      fetchPortalCoverage('member-1', { secret: 'test-secret', fetchFn }),
    ).resolves.toBeNull();
  });

  it('memberId が空なら通信せず null', async () => {
    const fetchFn = vi.fn(async () => jsonResponse(200, { success: true }));
    await expect(fetchPortalCoverage('', { secret: 'test-secret', fetchFn })).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('verifyPortalRecovery', () => {
  it('検証成功で旧本人キーを返す', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(200, { success: true, identityKey: 'member-old', rebound: true }),
    );
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn,
      }),
    ).resolves.toEqual({ ok: true, identityKey: 'member-old', rebound: true });
    expect(fetchFn).toHaveBeenCalledWith(
      PORTAL_AUTHENTICATOR_VERIFY_RECOVERY_URL,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          product: 'stamprally',
          recoveryId: '8KQ3Z9W4MD',
          code: '123456',
          newIdentityKey: 'member-new',
        }),
      }),
    );
  });

  it('429 はロックとして返す', async () => {
    const fetchFn = vi.fn(async () => jsonResponse(429, { success: false }));
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn,
      }),
    ).resolves.toEqual({ ok: false, locked: true });
  });

  it('シークレット未設定・通信失敗は null', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('network down');
    });
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', { secret: null, fetchFn }),
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(
      verifyPortalRecovery('8KQ3Z9W4MD', '123456', 'member-new', {
        secret: 'test-secret',
        fetchFn,
      }),
    ).resolves.toBeNull();
  });
});
