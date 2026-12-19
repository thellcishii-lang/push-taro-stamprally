// app/api/authenticator/recover/route.test.ts
// 引き継ぎ API:
// - この製品の復旧IDで通れば従来どおり付け替える（ポータルへは回さない）
// - この製品の連携が無い（not_found）場合だけポータルの復旧IDでも試す
// - ポータルで通れば旧本人キーのデータを付け替える（viaPortal）
// - コード違い・ロック・ポータル確認失敗は従来どおり一般エラー/429
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getVerifiedIdentity: vi.fn(),
  findActiveLinkByUid: vi.fn(),
  verifyRecoveryCode: vi.fn(),
  transferMemberData: vi.fn(),
  retargetLink: vi.fn(),
  normalizeRecoveryId: vi.fn((id: string) => id.replace(/-/g, '')),
  verifyPortalRecovery: vi.fn(),
  memberIdForDevice: vi.fn((uid: string) => `member-of-${uid}`),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/authenticator', () => ({
  getVerifiedIdentity: mocks.getVerifiedIdentity,
  findActiveLinkByUid: mocks.findActiveLinkByUid,
  verifyRecoveryCode: mocks.verifyRecoveryCode,
  transferMemberData: mocks.transferMemberData,
  retargetLink: mocks.retargetLink,
  normalizeRecoveryId: mocks.normalizeRecoveryId,
}));
vi.mock('@/lib/portal-authenticator-client', () => ({
  verifyPortalRecovery: mocks.verifyPortalRecovery,
}));
vi.mock('@/lib/event-coupon', () => ({
  memberIdForDevice: mocks.memberIdForDevice,
}));

import { POST } from './route';

const RECOVERY_ID = '8KQ3Z-9W4MD';

function request(body: unknown) {
  return new Request('http://localhost/api/authenticator/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getVerifiedIdentity.mockResolvedValue({ uid: 'uid-new', memberId: 'member-new' });
  mocks.findActiveLinkByUid.mockResolvedValue(null);
  mocks.normalizeRecoveryId.mockImplementation((id: string) => id.replace(/-/g, ''));
  mocks.memberIdForDevice.mockImplementation((uid: string) => `member-of-${uid}`);
  mocks.transferMemberData.mockResolvedValue({ transferredEventIds: ['event-1', 'event-2'] });
  mocks.retargetLink.mockResolvedValue(undefined);
  mocks.verifyPortalRecovery.mockResolvedValue(null);
});

describe('POST /api/authenticator/recover', () => {
  it('この製品の連携で通れば従来どおり付け替える（ポータルへ回さない）', async () => {
    const link = {
      recoveryId: '8KQ3Z9W4MD',
      customerUid: 'uid-old',
      status: 'active',
      memberId: 'member-old',
    };
    mocks.verifyRecoveryCode.mockResolvedValue({ result: { ok: true }, link });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ alreadyCurrent: false, eventCount: 2 });
    expect(mocks.transferMemberData).toHaveBeenCalledWith(
      { uid: 'uid-old', memberId: 'member-old' },
      { uid: 'uid-new', memberId: 'member-new' },
    );
    expect(mocks.retargetLink).toHaveBeenCalledWith(link, {
      uid: 'uid-new',
      memberId: 'member-new',
    });
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('この製品の連携が無ければポータルの復旧IDで引き継げる', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'not_found' },
      link: null,
    });
    mocks.verifyPortalRecovery.mockResolvedValue({
      ok: true,
      identityKey: 'member-old',
      rebound: true,
    });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      alreadyCurrent: false,
      eventCount: 2,
      viaPortal: true,
    });
    expect(mocks.verifyPortalRecovery).toHaveBeenCalledWith('8KQ3Z9W4MD', '123456', 'member-new');
    expect(mocks.transferMemberData).toHaveBeenCalledWith(
      { uid: '', memberId: 'member-old' },
      { uid: 'uid-new', memberId: 'member-new' },
    );
    expect(mocks.retargetLink).not.toHaveBeenCalled();
  });

  it('ポータルの旧本人キーが今の端末と同じなら alreadyCurrent', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'not_found' },
      link: null,
    });
    mocks.verifyPortalRecovery.mockResolvedValue({
      ok: true,
      identityKey: 'member-new',
      rebound: false,
    });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      alreadyCurrent: true,
      eventCount: 0,
      viaPortal: true,
    });
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });

  it('ポータルの identityKey が null なら一般エラー', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'not_found' },
      link: null,
    });
    mocks.verifyPortalRecovery.mockResolvedValue({ ok: true, identityKey: null, rebound: true });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(400);
    expect(mocks.transferMemberData).not.toHaveBeenCalled();
  });

  it('ポータル側ロックは 429', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'not_found' },
      link: null,
    });
    mocks.verifyPortalRecovery.mockResolvedValue({ ok: false, locked: true });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(429);
  });

  it('ポータルの確認に失敗したら従来どおり一般エラー', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'not_found' },
      link: null,
    });
    mocks.verifyPortalRecovery.mockResolvedValue(null);
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: '復旧IDまたはコードが正しくありません',
    });
  });

  it('コード違い（invalid）はポータルへ回さず一般エラー', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'invalid' },
      link: { recoveryId: '8KQ3Z9W4MD', customerUid: 'uid-old', status: 'active', memberId: '' },
    });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(400);
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('この製品側ロックは 429（ポータルへ回さない）', async () => {
    mocks.verifyRecoveryCode.mockResolvedValue({
      result: { ok: false, reason: 'locked' },
      link: { recoveryId: '8KQ3Z9W4MD', customerUid: 'uid-old', status: 'active', memberId: '' },
    });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(429);
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });

  it('この端末に別の連携が有効なら止める（既存ガード）', async () => {
    mocks.findActiveLinkByUid.mockResolvedValue({
      recoveryId: 'AAAAA11111',
      customerUid: 'uid-new',
      status: 'active',
      memberId: 'member-new',
    });
    const res = await POST(request({ recoveryId: RECOVERY_ID, code: '123456' }));
    expect(res.status).toBe(400);
    expect(mocks.verifyRecoveryCode).not.toHaveBeenCalled();
    expect(mocks.verifyPortalRecovery).not.toHaveBeenCalled();
  });
});
