// app/api/events/[eventId]/site-seo/route.test.ts
// SEO 設定 API: 現在値（未設定は null）と自動生成文面を返すこと、
// 項目ごとに保存できること、上限を超えた値は 400 で保存されない
// ことを検証する。検証・正規化の実体は lib/event-site-seo.ts。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireEventOwner: vi.fn(),
  updateEvent: vi.fn(),
}));

vi.mock('@/lib/event-auth', () => ({
  requireEventOwner: mocks.requireEventOwner,
}));
vi.mock('@/lib/event-store', () => ({
  updateEvent: mocks.updateEvent,
}));

import { GET, PUT } from './route';

const EVENT_ID = 'event-1';

const EVENT = {
  name: '森里村ウォーキングラリー',
  siteDescription: '',
  gourmetDefinition: '',
  siteSeoTitle: null,
  siteSeoDescription: null,
  siteSeoKeywords: null,
};

function callGet() {
  return GET(new Request(`http://localhost/api/events/${EVENT_ID}/site-seo`), {
    params: Promise.resolve({ eventId: EVENT_ID }),
  });
}

function callPut(body: unknown) {
  return PUT(
    new Request(`http://localhost/api/events/${EVENT_ID}/site-seo`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ eventId: EVENT_ID }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireEventOwner.mockResolvedValue({ uid: 'owner-1', event: EVENT });
  mocks.updateEvent.mockResolvedValue(undefined);
});

describe('GET /api/events/[eventId]/site-seo', () => {
  it('未設定は null で返し、自動生成文面を添える', async () => {
    const response = await callGet();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.title).toBeNull();
    expect(body.description).toBeNull();
    expect(body.keywords).toBeNull();
    expect(body.defaults.title).toBe(
      '森里村ウォーキングラリー｜スタンプラリー特設サイト',
    );
    expect(body.defaults.description).toContain('森里村ウォーキングラリー');
    expect(body.defaults.keywords).toContain('スタンプラリー');
  });

  it('保存値はそのまま返る', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      uid: 'owner-1',
      event: { ...EVENT, siteSeoTitle: '独自タイトル' },
    });
    const response = await callGet();
    const body = await response.json();
    expect(body.title).toBe('独自タイトル');
    expect(body.description).toBeNull();
  });
});

describe('PUT /api/events/[eventId]/site-seo', () => {
  it('タイトルだけを保存できる（他の項目には触れない）', async () => {
    const response = await callPut({ title: ' 独自タイトル ' });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteSeoTitle: '独自タイトル',
    });
    const body = await response.json();
    expect(body.title).toBe('独自タイトル');
    expect(body.description).toBeNull();
  });

  it('明示的な null は自動に戻す（未設定化）', async () => {
    mocks.requireEventOwner.mockResolvedValue({
      uid: 'owner-1',
      event: { ...EVENT, siteSeoKeywords: 'a,b' },
    });
    const response = await callPut({ keywords: null });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteSeoKeywords: null,
    });
    const body = await response.json();
    expect(body.keywords).toBeNull();
  });

  it('空文字も自動に戻す', async () => {
    const response = await callPut({ description: '  ' });
    expect(response.status).toBe(200);
    expect(mocks.updateEvent).toHaveBeenCalledWith(EVENT_ID, {
      siteSeoDescription: null,
    });
  });

  it('上限を超えたタイトルは 400 で、保存されない', async () => {
    const response = await callPut({ title: 'あ'.repeat(61) });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('60文字まで');
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });

  it('項目が無いリクエストは 400', async () => {
    const response = await callPut({});
    expect(response.status).toBe(400);
    expect(mocks.updateEvent).not.toHaveBeenCalled();
  });
});
