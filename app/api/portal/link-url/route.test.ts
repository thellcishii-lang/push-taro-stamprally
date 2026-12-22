// app/api/portal/link-url/route.test.ts
// 共通ポータル入口 URL: link_key はタイル同期の identityKey と同じ
// 本人キーにすること（SMS は電話番号ハッシュ、端末は別名解決済み）。
// 本人キーを付けられない場合は素の入口を返さない（別会員を作らない）。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolvePortalMember: vi.fn(),
  memberIdFromRequest: vi.fn(),
  buildUnifiedPortalSessionUrl: vi.fn(
    (key: string) =>
      `https://push-taro.com/api/portal/session?link_product=stamprally&link_key=${key}`,
  ),
}));

vi.mock('@/lib/portal', () => ({
  resolvePortalMember: mocks.resolvePortalMember,
}));
vi.mock('@/lib/event-member-auth', () => ({
  memberIdFromRequest: mocks.memberIdFromRequest,
}));
vi.mock('@/lib/portal-link', () => ({
  buildUnifiedPortalSessionUrl: mocks.buildUnifiedPortalSessionUrl,
}));

import { POST } from './route';

function request(body: unknown) {
  return new Request('http://localhost/api/portal/link-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-token',
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.buildUnifiedPortalSessionUrl.mockImplementation(
    (key: string) =>
      `https://push-taro.com/api/portal/session?link_product=stamprally&link_key=${key}`,
  );
});

describe('POST /api/portal/link-url', () => {
  it('eventId がある場合はプロジェクトの登録本人キーで作る（SMS の電話番号ハッシュ等）', async () => {
    mocks.memberIdFromRequest.mockResolvedValue({ memberId: 'phone-hash-1' });
    const res = await POST(request({ eventId: 'event-1' }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      url: 'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=phone-hash-1',
    });
    expect(mocks.memberIdFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      'event-1',
    );
    expect(mocks.resolvePortalMember).not.toHaveBeenCalled();
  });

  it('eventId が無い場合は端末キー（別名解決済み）で作る', async () => {
    mocks.resolvePortalMember.mockResolvedValue({
      memberId: 'member-1',
      uid: 'uid-1',
    });
    const res = await POST(request({}));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toContain('link_key=member-1');
  });

  it('本人キーを付けられない場合は素の入口を返さず 401', async () => {
    mocks.resolvePortalMember.mockResolvedValue(null);
    const res = await POST(request({}));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.url).toBeUndefined();
  });
});
