// app/api/ai/v1/events/[eventId]/site-settings/route.test.ts
// AI編集のサイト設定（表示内容）API:
// - 認証ガードで弾かれたらそのまま返し、保存しない
// - 正常時は管理画面と同じ検証を通して保存し、要約と履歴が残る
// - 省略した項目は現在値を維持する
// - 検証エラーは 400 で文章の理由を返す
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAiEditKey: vi.fn(),
  updateEvent: vi.fn(),
  recordAiEditLog: vi.fn(),
  findOrganizerByOwnerUid: vi.fn(),
}));

vi.mock('@/lib/firebase-admin', () => ({ db: {} }));
vi.mock('@/lib/event-auth', () => ({
  requireAiEditKey: mocks.requireAiEditKey,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));
vi.mock('@/lib/organizers', () => ({
  findOrganizerByOwnerUid: mocks.findOrganizerByOwnerUid,
}));
vi.mock('@/lib/event-ai-edit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/event-ai-edit')>()),
  recordAiEditLog: mocks.recordAiEditLog,
}));

import { GET, PUT } from './route';
import { emptySiteChatSettings, type SiteSettings } from '@/lib/event-site';

const EVENT_ID = 'event-1';

const EMPTY_SITE: SiteSettings = {
  siteDescription: '',
  gourmetDefinition: '',
  heroImageUrl: null,
  topVisual: null,
  siteIconUrl: null,
  themeColor: null,
  siteNotes: [],
  topBlocks: [],
  chat: emptySiteChatSettings(),
};

function guardOk() {
  mocks.requireAiEditKey.mockResolvedValue({
    keyId: 'aikey_1',
    keyLabel: '自宅のClaude',
    event: {
      id: EVENT_ID,
      ownerUid: 'owner-1',
      ...EMPTY_SITE,
      siteSeoTitle: null,
      siteSeoDescription: null,
      siteSeoKeywords: null,
    },
  });
}

function putRequest(body: unknown) {
  return new Request(
    `http://localhost/api/ai/v1/events/${EVENT_ID}/site-settings`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': 'secret' },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateEvent.mockResolvedValue(undefined);
  mocks.recordAiEditLog.mockResolvedValue(undefined);
  mocks.findOrganizerByOwnerUid.mockResolvedValue({
    billingOptionEnabled: false,
  });
  guardOk();
});

describe('PUT /api/ai/v1/events/[eventId]/site-settings', () => {
  it('認証で弾かれたらそのエラーを返し、保存しない', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      error: NextResponse.json({ error: 'キー不一致' }, { status: 401 }),
    });
    const response = await PUT(putRequest({ themeColor: '#123abc' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(401);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(mocks.recordAiEditLog).not.toHaveBeenCalled();
  });

  it('正常時は保存し、要約を返して履歴を残す', async () => {
    const response = await PUT(
      putRequest({
        themeColor: '#123ABC',
        siteNotes: [{ title: '集合場所', body: '駅前に集合してください' }],
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.themeColor).toBe('#123abc');
    expect(body.summary).toContain('テーマカラーを #123abc に変更しました');
    expect(body.summary).toContain('お知らせ（追加事項）を 1 件に変更しました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ themeColor: '#123abc' }),
    );
    expect(mocks.recordAiEditLog).toHaveBeenCalledWith(
      {},
      EVENT_ID,
      expect.objectContaining({
        keyId: 'aikey_1',
        target: 'site-settings',
        summary: body.summary,
      }),
    );
  });

  it('省略した項目は現在値を維持する', async () => {
    const response = await PUT(putRequest({}), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, EMPTY_SITE);
    const body = await response.json();
    expect(body.summary).toBe('サイト設定に変更はありませんでした');
  });

  it('不正な設定は 400 で理由を返し、保存しない', async () => {
    const response = await PUT(putRequest({ themeColor: 'red' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('テーマカラー');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});

describe('GET /api/ai/v1/events/[eventId]/site-settings', () => {
  it('現在の表示内容を返す', async () => {
    const response = await GET(
      new Request(`http://localhost/api/ai/v1/events/${EVENT_ID}/site-settings`, {
        headers: { 'X-AI-Key': 'secret' },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings).toEqual(EMPTY_SITE);
    expect(body.seo).toEqual({
      title: null,
      description: null,
      keywords: null,
    });
  });
});

describe('SEO設定（seo）', () => {
  it('PUT で seo だけを更新でき、要約にも入る', async () => {
    const response = await PUT(
      putRequest({ seo: { title: '独自タイトル', keywords: 'a,b' } }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.seo).toEqual({
      title: '独自タイトル',
      description: null,
      keywords: 'a,b',
    });
    expect(body.summary).toContain('SEOタイトルを変更しました');
    expect(body.summary).toContain('SEOキーワードを変更しました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        siteSeoTitle: '独自タイトル',
        siteSeoKeywords: 'a,b',
      }),
    );
  });

  it('seo の null は自動生成に戻す', async () => {
    mocks.requireAiEditKey.mockResolvedValue({
      keyId: 'aikey_1',
      keyLabel: '自宅のClaude',
      event: {
        id: EVENT_ID,
        ownerUid: 'owner-1',
        ...EMPTY_SITE,
        siteSeoTitle: '独自タイトル',
        siteSeoDescription: null,
        siteSeoKeywords: null,
      },
    });
    const response = await PUT(putRequest({ seo: { title: null } }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.seo.title).toBeNull();
    expect(body.summary).toContain('SEOタイトルを自動生成に戻しました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ siteSeoTitle: null }),
    );
  });

  it('seo の上限超えは 400 で理由を返し、保存しない', async () => {
    const response = await PUT(
      putRequest({ seo: { title: 'あ'.repeat(61) } }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('60文字まで');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('seo がオブジェクトでない場合は 400', async () => {
    const response = await PUT(putRequest({ seo: 'text' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});

describe('チャット設定（chat）', () => {
  it('chat の部分マージで更新でき、他の項目は維持される', async () => {
    const response = await PUT(
      putRequest({ chat: { enabled: true, inquiryEnabled: true } }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.siteSettings.chat.enabled).toBe(true);
    expect(body.siteSettings.chat.inquiryEnabled).toBe(true);
    expect(body.siteSettings.chat.openEnabled).toBe(false);
    expect(body.summary).toContain('チャット設定を変更しました');
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        chat: expect.objectContaining({ enabled: true, inquiryEnabled: true }),
      }),
    );
  });

  it('chat を省略したら現在値を維持する', async () => {
    const response = await PUT(putRequest({ themeColor: '#123abc' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ chat: emptySiteChatSettings() }),
    );
  });

  it('有料（paid）は課金オプション無効なら billing_option_required で断る', async () => {
    const response = await PUT(
      putRequest({
        chat: { enabled: true, shopMode: 'paid', shopChatPrice: 3000 },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe('billing_option_required');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('有料（paid）は課金オプション有効なら保存できる', async () => {
    mocks.findOrganizerByOwnerUid.mockResolvedValue({
      billingOptionEnabled: true,
    });
    const response = await PUT(
      putRequest({
        chat: { enabled: true, shopMode: 'paid', shopChatPrice: 3000 },
      }),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        chat: expect.objectContaining({ shopMode: 'paid', shopChatPrice: 3000 }),
      }),
    );
  });

  it('chat がオブジェクトでない場合は 400', async () => {
    const response = await PUT(putRequest({ chat: 'text' }), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
