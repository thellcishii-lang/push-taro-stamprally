// app/api/authenticator/status/route.test.ts
// 連携状態 API: この製品の連携に加え、共通ポータルの連携状態
// （portalCovered / portalRecoveryId）を返す。ポータルの確認に
// 失敗した場合は portalCovered: false に倒す。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getVerifiedIdentity: vi.fn(),
  findActiveLinkByUid: vi.fn(),
  formatRecoveryId: vi.fn((id: string) => id),
  fetchPortalCoverage: vi.fn(),
  getMemberAlias: vi.fn(),
  buildUnifiedPortalSessionUrl: vi.fn(
    (key: string) => `https://push-taro.com/api/portal/session?link_key=${key}`,
  ),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/authenticator', () => ({
  getVerifiedIdentity: mocks.getVerifiedIdentity,
  findActiveLinkByUid: mocks.findActiveLinkByUid,
  formatRecoveryId: mocks.formatRecoveryId,
}));
vi.mock('@/lib/portal-authenticator-client', () => ({
  fetchPortalCoverage: mocks.fetchPortalCoverage,
}));
vi.mock('@/lib/member-alias', () => ({
  getMemberAlias: mocks.getMemberAlias,
}));
vi.mock('@/lib/portal-link', () => ({
  buildUnifiedPortalSessionUrl: mocks.buildUnifiedPortalSessionUrl,
}));

import { POST } from './route';

function request() {
  return new Request('http://localhost/api/authenticator/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    body: '{}',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getVerifiedIdentity.mockResolvedValue({ uid: 'uid-1', memberId: 'member-1' });
  mocks.findActiveLinkByUid.mockResolvedValue(null);
  mocks.fetchPortalCoverage.mockResolvedValue(null);
  mocks.getMemberAlias.mockResolvedValue(null);
  mocks.formatRecoveryId.mockImplementation((id: string) => id);
  mocks.buildUnifiedPortalSessionUrl.mockImplementation(
    (key: string) => `https://push-taro.com/api/portal/session?link_key=${key}`,
  );
});

describe('POST /api/authenticator/status', () => {
  it('ポータル連携済みなら portalCovered と復旧IDを返す', async () => {
    mocks.fetchPortalCoverage.mockResolvedValue({
      portalLinked: true,
      authenticatorLinked: true,
      recoveryId: '8KQ3Z-9W4MD',
    });
    const res = await POST(request());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      linked: false,
      recoveryId: null,
      portalCovered: true,
      portalRecoveryId: '8KQ3Z-9W4MD',
      portalSessionUrl: 'https://push-taro.com/api/portal/session?link_key=member-1',
    });
    expect(mocks.fetchPortalCoverage).toHaveBeenCalledWith('member-1');
  });

  it('ポータルの確認に失敗したら portalCovered: false に倒す', async () => {
    mocks.fetchPortalCoverage.mockResolvedValue(null);
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.portalCovered).toBe(false);
    expect(body.portalRecoveryId).toBeNull();
  });

  it('ポータル紐付けだけ（連携なし）なら復旧IDは出さない', async () => {
    mocks.fetchPortalCoverage.mockResolvedValue({
      portalLinked: true,
      authenticatorLinked: false,
      recoveryId: null,
    });
    const res = await POST(request());
    const body = await res.json();
    expect(body.portalCovered).toBe(false);
    expect(body.portalRecoveryId).toBeNull();
  });

  it('この製品の連携は従来どおり返す', async () => {
    mocks.findActiveLinkByUid.mockResolvedValue({
      recoveryId: '8KQ3Z9W4MD',
      customerUid: 'uid-1',
      status: 'active',
      memberId: 'member-1',
    });
    const res = await POST(request());
    const body = await res.json();
    expect(body.linked).toBe(true);
    expect(body.recoveryId).toBe('8KQ3Z9W4MD');
  });

  it('別名が付いた端末では、別名解決済みのキーで入口 URL を作る（タイル同期と同じキー）', async () => {
    mocks.getMemberAlias.mockResolvedValue('member-alias-resolved');
    const res = await POST(request());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.portalSessionUrl).toBe(
      'https://push-taro.com/api/portal/session?link_key=member-alias-resolved',
    );
    expect(mocks.getMemberAlias).toHaveBeenCalledWith('member-1');
    expect(mocks.fetchPortalCoverage).toHaveBeenCalledWith(
      'member-alias-resolved',
    );
  });

  it('認証が無ければ 401', async () => {
    mocks.getVerifiedIdentity.mockResolvedValue(null);
    const res = await POST(request());
    expect(res.status).toBe(401);
    expect(mocks.fetchPortalCoverage).not.toHaveBeenCalled();
  });
});
