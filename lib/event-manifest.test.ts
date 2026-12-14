// lib/event-manifest.test.ts
// ラリー別 manifest の組み立て: start_url / 名前はラリーごとに
// 違い、アイコンは「主催者設定があればその画像、無ければ既定
// アイコン」で切り替わることを検証する。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getEvent: vi.fn(),
}));

vi.mock('./event-store', () => ({
  getEvent: mocks.getEvent,
}));

import { buildEventManifest } from './event-manifest';

const EVENT_ID = 'event-1';
const CUSTOM_ICON =
  'https://storage.googleapis.com/bucket/events/event-1/site-images/a.png';
const DEFAULT_ICONS = [
  { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildEventManifest', () => {
  it('アイコン未設定: 既定アイコン、名前はラリー名｜Push-taro.スタンプラリー', async () => {
    mocks.getEvent.mockResolvedValue({ name: 'テストラリー', appIconUrl: null });
    const manifest = await buildEventManifest(EVENT_ID);
    expect(manifest.name).toBe('テストラリー｜Push-taro.スタンプラリー');
    expect(manifest.short_name).toBe('テストラリー');
    expect(manifest.start_url).toBe(`/e/${EVENT_ID}`);
    expect(manifest.scope).toBe(`/e/${EVENT_ID}`);
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });

  it('アイコン設定済み: その画像を指す', async () => {
    mocks.getEvent.mockResolvedValue({
      name: 'テストラリー',
      appIconUrl: CUSTOM_ICON,
    });
    const manifest = await buildEventManifest(EVENT_ID);
    expect(manifest.icons).toEqual([
      { src: CUSTOM_ICON, sizes: '512x512', purpose: 'any' },
    ]);
  });

  it('ラリーが取れない: 汎用名＋既定アイコンで返す', async () => {
    mocks.getEvent.mockResolvedValue(null);
    const manifest = await buildEventManifest(EVENT_ID);
    expect(manifest.name).toBe('Push-taro.スタンプラリー');
    expect(manifest.short_name).toBe('EVENT');
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });

  it('取得で例外が出ても manifest 自体は返す', async () => {
    mocks.getEvent.mockRejectedValue(new Error('firestore down'));
    const manifest = await buildEventManifest(EVENT_ID);
    expect(manifest.name).toBe('Push-taro.スタンプラリー');
    expect(manifest.icons).toEqual(DEFAULT_ICONS);
  });
});
