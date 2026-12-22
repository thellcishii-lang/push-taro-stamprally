// app/api/ai/v1/events/[eventId]/exhibitors/[exhibitorId]/route.test.ts
// AI編集の参加店1件 API:
// - 協賛・スポットは 404（範囲ガード）
// - 編集は名前・メールだけ（種類変更・チェックポイント設定は 400）
// - 削除は confirmed 必須（409＋対象内容）、履歴ガードの 409 はそのまま返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  getExhibitor: vi.fn(),
  updateExhibitorLpPage: vi.fn(),
  updateExhibitorBasicInfo: vi.fn(),
  deleteExhibitor: vi.fn(),
  recordAiEditLog: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-coupon', () => ({
  getExhibitor: mocks.getExhibitor,
  updateExhibitorLpPage: mocks.updateExhibitorLpPage,
}));
vi.mock('@/lib/exhibitor-admin', () => ({
  updateExhibitorBasicInfo: mocks.updateExhibitorBasicInfo,
  deleteExhibitor: mocks.deleteExhibitor,
}));
vi.mock('@/lib/event-ai-edit', () => ({
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { DELETE, GET, PATCH } from './route';

const EVENT_ID = 'event-1';
const SHOP_ID = 'shop-1';

const SHOP = {
  id: SHOP_ID,
  name: '八百屋',
  email: 'yaoya@example.com',
  kind: 'shop',
  source: 'admin',
  delistedAt: null,
  closedAt: null,
  couponPaid: true,
  lpPage: null,
  pageStyle: 'basic',
};

const params = {
  params: Promise.resolve({ eventId: EVENT_ID, exhibitorId: SHOP_ID }),
};

function request(method: string, body?: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/exhibitors/${SHOP_ID}`,
    {
      method,
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'test-key' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: 'テストキー',
    event: { id: EVENT_ID, ownerUid: 'owner-1' },
  });
  mocks.getExhibitor.mockResolvedValue(SHOP);
  mocks.updateExhibitorBasicInfo.mockResolvedValue({
    ok: true,
    exhibitor: { ...SHOP, name: '八百屋本店' },
  });
  mocks.updateExhibitorLpPage.mockResolvedValue(undefined);
  mocks.deleteExhibitor.mockResolvedValue({ ok: true });
  mocks.recordAiEditLog.mockResolvedValue(undefined);
});

describe('GET（参加店1件）', () => {
  it('参加店を返す', async () => {
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.exhibitor).toMatchObject({ id: SHOP_ID, kind: 'shop' });
  });

  it('協賛・スポットは 404', async () => {
    mocks.getExhibitor.mockResolvedValue({ ...SHOP, kind: 'spot' });
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(404);
  });
});

describe('PATCH（基本情報の編集）', () => {
  it('名前・メールを更新できる', async () => {
    const response = await PATCH(
      request('PATCH', { name: '八百屋本店' }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorBasicInfo).toHaveBeenCalledWith(
      EVENT_ID,
      SHOP_ID,
      { name: '八百屋本店', email: undefined },
    );
    const data = await response.json();
    expect(data.summary).toContain('八百屋本店');
  });

  it('種類の変更は 400 で断る', async () => {
    const response = await PATCH(
      request('PATCH', { kind: 'advertiser' }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorBasicInfo).not.toHaveBeenCalled();
  });

  it('チェックポイント設定の変更は 400 で断る', async () => {
    const response = await PATCH(
      request('PATCH', { checkpointNumber: 3 }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorBasicInfo).not.toHaveBeenCalled();
  });

  it('lib の 409（メール重複）はそのまま返す', async () => {
    mocks.updateExhibitorBasicInfo.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'そのメールアドレスは既に登録されています',
    });
    const response = await PATCH(
      request('PATCH', { email: 'dup@example.com' }),
      params,
    );
    expect(response.status).toBe(409);
  });
});

describe('DELETE（参加店の削除）', () => {
  it('confirmed が無ければ 409 で対象を返し、削除しない', async () => {
    const response = await DELETE(request('DELETE', {}), params);
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.confirmationRequired).toBe(true);
    expect(data.pendingExhibitor).toMatchObject({ id: SHOP_ID });
    expect(data.summary).toContain('削除します');
    expect(mocks.deleteExhibitor).not.toHaveBeenCalled();
  });

  it('confirmed で削除できる', async () => {
    const response = await DELETE(
      request('DELETE', { confirmed: true }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.deleteExhibitor).toHaveBeenCalledWith(EVENT_ID, SHOP_ID);
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      expect.anything(),
      EVENT_ID,
      expect.objectContaining({ action: 'delete' }),
    );
  });

  it('履歴がある参加店は lib の 409 と理由を返す', async () => {
    mocks.deleteExhibitor.mockResolvedValue({
      ok: false,
      status: 409,
      error: '履歴があるため削除できません',
      blockers: ['クーポン'],
    });
    const response = await DELETE(
      request('DELETE', { confirmed: true }),
      params,
    );
    expect(response.status).toBe(409);
    const data = await response.json();
    expect(data.blockers).toEqual(['クーポン']);
  });

  it('認証で弾かれたらそのエラーを返す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await DELETE(
      request('DELETE', { confirmed: true }),
      params,
    );
    expect(response.status).toBe(401);
  });
});

describe('PATCH（LP風ページ）', () => {
  it('LP必須スロットが不足したまま pageStyle=lp は 400 + lpMissing で断る', async () => {
    const response = await PATCH(
      request('PATCH', {
        pageStyle: 'lp',
        lpPage: { catchCopy: '新鮮な野菜を毎日' },
      }),
      params,
    );
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.lpMissing).toEqual(['メニュー・価格', '営業時間', 'お店の場所']);
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
  });

  it('必須スロットがそろえば lpPage と pageStyle を保存する', async () => {
    const response = await PATCH(
      request('PATCH', {
        pageStyle: 'lp',
        lpPage: {
          catchCopy: '新鮮な野菜を毎日',
          shop: {
            menuItems: [{ name: '野菜セット', price: 800, couponPrice: 700 }],
            shopInfo: { hours: '9:00〜18:00', location: '駅前商店街' },
          },
        },
      }),
      params,
    );
    expect(response.status).toBe(200);
    expect(mocks.updateExhibitorLpPage).toHaveBeenCalledWith(
      EVENT_ID,
      SHOP_ID,
      expect.objectContaining({ catchCopy: '新鮮な野菜を毎日' }),
      'lp',
    );
  });

  it('lpPage の形式が不正なら 400 で断る', async () => {
    const response = await PATCH(
      request('PATCH', {
        lpPage: {
          shop: { menuItems: [{ name: '品', price: 100, couponPrice: 200 }] },
        },
      }),
      params,
    );
    expect(response.status).toBe(400);
    expect(mocks.updateExhibitorLpPage).not.toHaveBeenCalled();
  });
});
