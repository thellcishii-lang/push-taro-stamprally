// app/api/events/[eventId]/site/pages/[pageId]/route.test.ts
// 特設サイトの説明ページ公開 API: 公開済みのページだけを返し、
// 下書き・不存在は 404 になることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
  getSitePage: vi.fn(),
}));

vi.mock('@/lib/event-store', () => ({
  getEvent: mocks.getEvent,
}));
vi.mock('@/lib/event-site-pages', () => ({
  getSitePage: mocks.getSitePage,
}));
vi.mock('@/lib/firebase-admin', () => ({
  authAdmin: { verifyIdToken: vi.fn() },
  db: {},
}));

import { GET } from './route';

const EVENT_ID = 'event-1';
const PAGE_ID = 'page-1';

function callGet(pageId: string = PAGE_ID) {
  return GET(new Request('http://localhost'), {
    params: Promise.resolve({ eventId: EVENT_ID, pageId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getEvent.mockResolvedValue({ id: EVENT_ID, name: 'テスト' });
});

describe('GET /api/events/[eventId]/site/pages/[pageId]', () => {
  it('公開済みのページを返す（表示に必要な項目だけ）', async () => {
    mocks.getSitePage.mockResolvedValue({
      id: PAGE_ID,
      title: 'ルール',
      topImageUrl: 'https://example.com/top.jpg',
      blocks: [{ type: 'text', text: '本文' }],
      published: true,
      showTag: false,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    });
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.page).toEqual({
      id: PAGE_ID,
      title: 'ルール',
      topImageUrl: 'https://example.com/top.jpg',
      blocks: [{ type: 'text', text: '本文' }],
    });
  });

  it('下書きのページは 404', async () => {
    mocks.getSitePage.mockResolvedValue({
      id: PAGE_ID,
      title: 'ルール',
      topImageUrl: null,
      blocks: [],
      published: false,
      showTag: true,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    });
    const response = await callGet();
    expect(response.status).toBe(404);
  });

  it('ページが無ければ 404、イベントが無ければ 404', async () => {
    mocks.getSitePage.mockResolvedValue(null);
    expect((await callGet()).status).toBe(404);

    mocks.getEvent.mockResolvedValue(null);
    expect((await callGet()).status).toBe(404);
    expect(mocks.getSitePage).toHaveBeenCalledTimes(1);
  });
});
