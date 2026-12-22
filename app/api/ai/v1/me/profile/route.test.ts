// app/api/ai/v1/me/profile/route.test.ts
// 自分専用キーによるプロフィールAPIのスコープ検証:
// - 参加店は店舗プロフィールだけ、協賛は広告主ページ＋pageStyle だけを扱える
// - 種類違いの項目は 400 で、保存もされない
// - 保存は必ずキー本人の exhibitorId に対して行われる（他店に触れない）
// - 変更は aiEditLogs に記録される
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireExhibitorAiKey: vi.fn(),
  getShopProfile: vi.fn(),
  updateShopProfile: vi.fn(),
  getAdvertiserPageState: vi.fn(),
  saveAdvertiserPage: vi.fn(),
  recordAiEditLog: vi.fn(),
  updateExhibitorChatComment: vi.fn(),
  updateExhibitorChatIconUrl: vi.fn(),
  updateExhibitorLpPage: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireExhibitorAiKey: mocks.requireExhibitorAiKey,
}));
vi.mock('@/lib/event-shop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-shop')>();
  return {
    ...actual,
    getShopProfile: mocks.getShopProfile,
    updateShopProfile: mocks.updateShopProfile,
  };
});
vi.mock('@/lib/event-ads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-ads')>();
  return {
    ...actual,
    getAdvertiserPageState: mocks.getAdvertiserPageState,
    saveAdvertiserPage: mocks.saveAdvertiserPage,
  };
});
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));
vi.mock('@/lib/event-coupon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/event-coupon')>();
  return {
    ...actual,
    updateExhibitorChatComment: mocks.updateExhibitorChatComment,
    updateExhibitorChatIconUrl: mocks.updateExhibitorChatIconUrl,
    updateExhibitorLpPage: mocks.updateExhibitorLpPage,
  };
});

import { GET, PATCH } from './route';

const EVENT_ID = 'event-1';
const EXHIBITOR_ID = 'exhibitor-1';

const CURRENT_PROFILE = {
  displayName: '',
  address: '飯能市1-1',
  phone: '',
  hoursText: '',
  menuName: '',
  menuDescription: '',
  description: '現在のお店の紹介',
  coverImageUrl: null,
  photoUrls: [],
  instagramUrl: '',
  links: [],
  location: null,
  freeDish: null,
  loginReward: null,
  published: true,
};

function guard(kind: 'shop' | 'advertiser') {
  return {
    keyId: 'exkey_1',
    keyLabel: '自分のClaude',
    eventId: EVENT_ID,
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
    exhibitor: {
      id: EXHIBITOR_ID,
      kind,
      name: kind === 'advertiser' ? '協賛社A' : 'お店A',
      chatComment: '現在のひとこと',
      chatIconUrl: null,
      lpPage: null,
      pageStyle: 'basic',
    },
  };
}

function patchRequest(body: unknown) {
  return new Request('http://localhost/api/ai/v1/me/profile', {
    method: 'PATCH',
    headers: { 'X-AI-Key': 'secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getShopProfile.mockResolvedValue({ ...CURRENT_PROFILE });
  mocks.updateShopProfile.mockImplementation(
    async (_db: unknown, _eventId: string, _id: string, value: unknown) => ({
      ok: true,
      profile: value,
    }),
  );
  mocks.getAdvertiserPageState.mockResolvedValue({
    page: { description: '現在の説明', imageUrl: null, linkUrl: null },
    pageStyle: 'basic',
    lpPage: null,
  });
  mocks.saveAdvertiserPage.mockImplementation(
    async (
      _db: unknown,
      _eventId: string,
      _id: string,
      page: unknown,
      pageStyle: unknown,
      lpPage?: unknown,
    ) => ({ ok: true, state: { page, pageStyle, lpPage: lpPage ?? null } }),
  );
  mocks.updateExhibitorLpPage.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET /api/ai/v1/me/profile', () => {
  it('参加店には店舗プロフィールだけを返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('shop'));
    const res = await GET(
      new Request('http://localhost/api/ai/v1/me/profile'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.shopProfile.description).toBe('現在のお店の紹介');
    expect(body.profile.advertiserPage).toBeUndefined();
    expect(mocks.getAdvertiserPageState).not.toHaveBeenCalled();
  });

  it('協賛には広告主ページと pageStyle を返す', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('advertiser'));
    const res = await GET(
      new Request('http://localhost/api/ai/v1/me/profile'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.advertiserPage.description).toBe('現在の説明');
    expect(body.profile.pageStyle).toBe('basic');
    expect(body.profile.shopProfile).toBeUndefined();
  });
});

describe('PATCH /api/ai/v1/me/profile（参加店）', () => {
  beforeEach(() => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('shop'));
  });

  it('送った項目だけを現在値に重ねて本人のプロフィールを保存する', async () => {
    const res = await PATCH(patchRequest({ description: '新しい紹介' }));
    expect(res.status).toBe(200);
    expect(mocks.updateShopProfile).toHaveBeenCalledTimes(1);
    const [, eventId, exhibitorId, value] =
      mocks.updateShopProfile.mock.calls[0];
    expect(eventId).toBe(EVENT_ID);
    expect(exhibitorId).toBe(EXHIBITOR_ID);
    expect(value.description).toBe('新しい紹介');
    // 送っていない項目は現在値のまま
    expect(value.address).toBe('飯能市1-1');
    expect(mocks.recordAiEditLog).toHaveBeenCalledTimes(1);
  });

  it('広告主ページの項目を送ると 400 で保存しない', async () => {
    const res = await PATCH(
      patchRequest({ advertiserPage: { description: 'x' } }),
    );
    expect(res.status).toBe(400);
    expect(mocks.updateShopProfile).not.toHaveBeenCalled();
    expect(mocks.saveAdvertiserPage).not.toHaveBeenCalled();
  });

  it('変更項目が無いと 400', async () => {
    const res = await PATCH(patchRequest({}));
    expect(res.status).toBe(400);
    expect(mocks.updateShopProfile).not.toHaveBeenCalled();
  });

  it('LP必須スロットが不足したまま pageStyle=lp は 400 + lpMissing で断る', async () => {
    const res = await PATCH(
      patchRequest({
        pageStyle: 'lp',
        lpPage: { catchCopy: '焼きたて熱々' },
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.lpMissing).toEqual(['メニュー・価格', '営業時間', 'お店の場所']);
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
  });

  it('必須スロットがそろえば LP風で保存できる', async () => {
    const res = await PATCH(
      patchRequest({
        pageStyle: 'lp',
        lpPage: {
          catchCopy: '焼きたて熱々',
          shop: {
            menuItems: [{ name: 'たこ焼き8個', price: 600, couponPrice: 500 }],
            shopInfo: { hours: '11:00〜21:00', location: '駅から徒歩5分' },
          },
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      expect.objectContaining({ catchCopy: '焼きたて熱々' }),
      'lp',
    );
  });
});

describe('PATCH /api/ai/v1/me/profile（協賛）', () => {
  beforeEach(() => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('advertiser'));
  });

  it('pageStyle だけの変更も保存できる（現在ページは維持）', async () => {
    const res = await PATCH(patchRequest({ pageStyle: 'basic' }));
    expect(res.status).toBe(200);
    expect(mocks.saveAdvertiserPage).toHaveBeenCalledTimes(1);
    const [, eventId, exhibitorId, page, pageStyle] =
      mocks.saveAdvertiserPage.mock.calls[0];
    expect(eventId).toBe(EVENT_ID);
    expect(exhibitorId).toBe(EXHIBITOR_ID);
    expect(page.description).toBe('現在の説明');
    expect(pageStyle).toBe('basic');
    const body = await res.json();
    expect(body.profile.pageStyle).toBe('basic');
  });

  it('LP必須スロットが不足したまま pageStyle=lp は 400 + lpMissing で断る', async () => {
    const res = await PATCH(patchRequest({ pageStyle: 'lp' }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.lpMissing).toEqual([
      'キャッチコピー',
      '魅力・特長',
      '料金プラン・価格',
      'アクセス情報',
      '問い合わせ先',
    ]);
    expect(mocks.saveAdvertiserPage).not.toHaveBeenCalled();
  });

  it('必須スロットがそろえば LP風で保存できる', async () => {
    const res = await PATCH(
      patchRequest({
        pageStyle: 'lp',
        lpPage: {
          catchCopy: '静かな山あいの湯宿',
          advertiser: {
            benefits: [{ title: '源泉かけ流し', body: '泉温42℃の湯' }],
            plans: [{ name: '1泊2食', price: 12000, unit: '1名' }],
            access: { transport: '駅からバス15分' },
            cta: { buttonUrl: 'https://example.com/reserve' },
          },
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.saveAdvertiserPage).toHaveBeenCalledTimes(1);
    const body = await res.json();
    expect(body.profile.pageStyle).toBe('lp');
    expect(body.profile.lpMissing).toEqual([]);
  });

  it('広告主ページの部分変更は現在値に重ねる', async () => {
    const res = await PATCH(
      patchRequest({
        advertiserPage: { linkUrl: 'https://example.com' },
      }),
    );
    expect(res.status).toBe(200);
    const [, , , page, pageStyle] = mocks.saveAdvertiserPage.mock.calls[0];
    expect(page.linkUrl).toBe('https://example.com');
    expect(page.description).toBe('現在の説明');
    expect(pageStyle).toBe('basic');
  });

  it('店舗プロフィールの項目を送ると 400 で保存しない', async () => {
    const res = await PATCH(patchRequest({ address: '飯能市2-2' }));
    expect(res.status).toBe(400);
    expect(mocks.saveAdvertiserPage).not.toHaveBeenCalled();
    expect(mocks.updateShopProfile).not.toHaveBeenCalled();
  });

  it('不正な pageStyle は 400', async () => {
    const res = await PATCH(patchRequest({ pageStyle: 'fancy' }));
    expect(res.status).toBe(400);
    expect(mocks.saveAdvertiserPage).not.toHaveBeenCalled();
  });
});

describe('チャットのひとこと・アイコン（参加店のみ）', () => {
  it('chatComment だけの PATCH で保存され、店舗プロフィールは触らない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('shop'));
    const response = await PATCH(
      patchRequest({ chatComment: ' よろしくお願いします ' }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.profile.chatComment).toBe('よろしくお願いします');
    expect(body.summary).toContain('chatComment');
    expect(mocks.updateExhibitorChatComment).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'よろしくお願いします',
    );
    expect(mocks.updateShopProfile).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).toHaveBeenCalled();
  });

  it('chatIconUrl は https のみ受け付け、http は 400', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('shop'));
    const ok = await PATCH(
      patchRequest({ chatIconUrl: 'https://example.com/icon.png' }),
    );
    expect(ok.status).toBe(200);
    expect(mocks.updateExhibitorChatIconUrl).toHaveBeenCalledWith(
      EVENT_ID,
      EXHIBITOR_ID,
      'https://example.com/icon.png',
    );
    const ng = await PATCH(
      patchRequest({ chatIconUrl: 'http://example.com/icon.png' }),
    );
    expect(ng.status).toBe(400);
  });

  it('協賛が chatComment を送ると 400 で保存されない', async () => {
    mocks.requireExhibitorAiKey.mockResolvedValue(guard('advertiser'));
    const response = await PATCH(patchRequest({ chatComment: 'こんにちは' }));
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorChatComment).not.toHaveBeenCalled();
  });
});
