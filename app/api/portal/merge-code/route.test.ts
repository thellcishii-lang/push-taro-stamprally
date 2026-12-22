// app/api/portal/merge-code/route.test.ts
// ポータル統合コードの発行・入力 API の検証。
// 主案内は逆向き（action: 'issue' でこのアプリが発行し、ホーム画面の
// マイポータルに貼る）。入力は予備で、アプリ発行コードの入力は
// wrong_direction、未連携の発行は not_linked をコード付きで返す。
// 本人キーはタイル同期と同じキー（memberIdFromRequest）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(async () => null as number | null),
  memberIdFromRequest: vi.fn(),
  getEvent: vi.fn(),
  issuePortalMergeCode: vi.fn(),
  redeemPortalMergeCode: vi.fn(),
}));

vi.mock('@/lib/rate-limit', () => ({
  enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
}));
vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/portal-link', () => ({
  issuePortalMergeCode: mocks.issuePortalMergeCode,
  redeemPortalMergeCode: mocks.redeemPortalMergeCode,
}));

import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.enforceRateLimit.mockResolvedValue(null);
  mocks.memberIdFromRequest.mockResolvedValue({ memberId: 'member-1' });
  mocks.getEvent.mockResolvedValue({ id: 'event-1', name: 'テスト' });
  mocks.issuePortalMergeCode.mockResolvedValue({
    status: 'issued',
    code: 'ABCD-2345',
    expiresAt: '2026-12-22T09:10:00.000Z',
  });
  mocks.redeemPortalMergeCode.mockResolvedValue('merged');
});

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/portal/merge-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/portal/merge-code（発行・逆向き）', () => {
  it('action: issue でコードと期限を返す', async () => {
    const res = await post({ eventId: 'event-1', action: 'issue' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      code: 'ABCD-2345',
      expiresAt: '2026-12-22T09:10:00.000Z',
    });
    expect(mocks.memberIdFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      'event-1'
    );
    expect(mocks.issuePortalMergeCode).toHaveBeenCalledWith(
      { id: 'event-1', name: 'テスト' },
      'member-1',
    );
    // 発行・入力とも厳しめのレート制限（10回/分）
    expect(mocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.anything(),
      'portal-merge-code',
      10,
      60 * 1000,
    );
  });

  it('未連携なら not_linked をコード付きで返す', async () => {
    mocks.issuePortalMergeCode.mockResolvedValue({ status: 'not-linked' });
    const res = await post({ eventId: 'event-1', action: 'issue' });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ code: 'not_linked' });
  });

  it('未登録なら 403', async () => {
    mocks.issuePortalMergeCode.mockResolvedValue({
      status: 'not-registered',
    });
    const res = await post({ eventId: 'event-1', action: 'issue' });
    expect(res.status).toBe(403);
  });
});

describe('POST /api/portal/merge-code（入力・予備）', () => {
  it('コード入力で統合できたら merged を返す', async () => {
    const res = await post({ eventId: 'event-1', code: ' ABCD-2345 ' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ merged: true, added: true });
    expect(mocks.redeemPortalMergeCode).toHaveBeenCalledWith(
      { id: 'event-1', name: 'テスト' },
      'member-1',
      'ABCD-2345',
    );
  });

  it('アプリ発行コードの入力は wrong_direction をコード付きで返す', async () => {
    mocks.redeemPortalMergeCode.mockResolvedValue('wrong-direction');
    const res = await post({ eventId: 'event-1', code: 'ABCD-2345' });
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'このコードはマイポータルの設定画面で入力してください',
      code: 'wrong_direction',
    });
  });

  it('コードが無ければ 400 で何も呼ばない', async () => {
    const res = await post({ eventId: 'event-1' });
    expect(res.status).toBe(400);
    expect(mocks.redeemPortalMergeCode).not.toHaveBeenCalled();
    expect(mocks.issuePortalMergeCode).not.toHaveBeenCalled();
  });

  it('プロジェクトが無ければ 404', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const res = await post({ eventId: 'event-x', action: 'issue' });
    expect(res.status).toBe(404);
  });
});
