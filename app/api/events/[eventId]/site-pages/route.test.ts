// app/api/events/[eventId]/site-pages/route.test.ts
// 特設サイトの説明ページ API（主催者）: 一覧・作成と、検証エラーが
// 400 で返ることを検証する。検証の実体は lib/event-site.ts の純粋関数。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  listSitePages: vi.fn(),
  createSitePage: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-site-pages', () => ({
  listSitePages: mocks.listSitePages,
  createSitePage: mocks.createSitePage,
}));

import { GET, POST } from './route';

const EVENT_ID = 'event-1';

function callGet() {
  return GET(new Request(`http://localhost/api/events/${EVENT_ID}/site-pages`), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

function callPost(body: unknown) {
  return POST(
    new Request(`http://localhost/api/events/${EVENT_ID}/site-pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ eventId: EVENT_ID }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({
    uid: 'owner-1',
    event: { id: EVENT_ID },
  });
  mocks.listSitePages.mockResolvedValue([]);
  mocks.createSitePage.mockImplementation(
    async (_eventId: string, input: unknown) => ({
      id: 'page-1',
      ...(input as Record<string, unknown>),
      createdAt: '',
      updatedAt: '',
    }),
  );
});

describe('GET /api/events/[eventId]/site-pages', () => {
  it('主催者のページ一覧（下書き含む）を返す', async () => {
    mocks.listSitePages.mockResolvedValue([
      { id: 'page-1', title: 'ルール', published: false, showTag: true },
    ]);
    const response = await callGet();
    expect(response.status).toBe(200);
    expect(mocks.listSitePages).toHaveBeenCalledWith(EVENT_ID);
    const body = await response.json();
    expect(body.pages).toHaveLength(1);
    expect(body.pages[0].title).toBe('ルール');
  });

  it('主催者でなければ一覧を返さない', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      error: new Response(JSON.stringify({ error: '権限がありません' }), {
        status: 403,
      }),
    });
    const response = await callGet();
    expect(response.status).toBe(403);
    expect(mocks.listSitePages).not.toHaveBeenCalled();
  });
});

describe('POST /api/events/[eventId]/site-pages', () => {
  it('ページを作成する（タグ表示の既定は true）', async () => {
    const response = await callPost({
      title: ' ルール ',
      topImageUrl: null,
      blocks: [{ type: 'text', text: '本文' }],
      published: true,
    });
    expect(response.status).toBe(201);
    expect(mocks.createSitePage).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({
        title: 'ルール',
        published: true,
        showTag: true,
      }),
    );
    const body = await response.json();
    expect(body.page.id).toBe('page-1');
  });

  it('タイトルが空なら 400 で、作成しない', async () => {
    const response = await callPost({ title: ' ', blocks: [] });
    expect(response.status).toBe(400);
    expect(mocks.createSitePage).not.toHaveBeenCalled();
  });

  it('リンクブロックのリンク先が不正なら 400 で、作成しない', async () => {
    const response = await callPost({
      title: 'ルール',
      blocks: [
        {
          type: 'link',
          label: 'リンク',
          pageId: 'page-1',
          url: 'https://example.com/',
        },
      ],
    });
    expect(response.status).toBe(400);
    expect(mocks.createSitePage).not.toHaveBeenCalled();
  });
});
