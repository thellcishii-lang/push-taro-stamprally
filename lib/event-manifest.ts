// lib/event-manifest.ts
// スタンプラリーの参加者ページ用 Web App Manifest を組み立てる共通処理。
//
// iPhone で「ホーム画面に追加」したときに Safari のブックマークでは
// なく Web アプリ（スタンドアローン）として開かれるために必要。
// start_url / scope をそのラリーの参加者ページに絞り、名前には
// ラリー名を使う（複数のラリーを追加しても見分けられる）。
// アイコンもラリーごとに差し替えられる: 主催者が設定した画像
// （event.appIconUrl）があればそれを指し、無ければ全ラリー共通の
// 既定アイコンになる。
// ラリーが取れない場合は汎用名で返す（追加自体はできるようにする）。
import { NextResponse } from 'next/server';
import { getEvent } from './event-store';

/** manifest 本体を組み立てる（テスト対象）。 */
export async function buildEventManifest(eventId: string) {
  let eventName = '';
  let appIconUrl: string | null = null;
  try {
    const event = await getEvent(eventId);
    if (event) {
      eventName = event.name;
      appIconUrl = event.appIconUrl;
    }
  } catch {
    // 名前・アイコンが取れなくても manifest 自体は返す
  }

  const pagePath = `/e/${eventId}`;
  return {
    name: eventName ? `${eventName}｜Push-taro.スタンプラリー` : 'Push-taro.スタンプラリー',
    short_name: eventName || 'EVENT',
    id: pagePath,
    start_url: pagePath,
    scope: pagePath,
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#8B5E34',
    // 主催者がアイコンを設定したラリーはその画像を指す。
    // 未設定なら全ラリー共通の既定アイコン。
    icons: appIconUrl
      ? [{ src: appIconUrl, sizes: '512x512', purpose: 'any' }]
      : [
          { src: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
  };
}

/** manifest を JSON レスポンスとして返す（route が使う）。 */
export async function eventManifestResponse(eventId: string) {
  const manifest = await buildEventManifest(eventId);
  return NextResponse.json(manifest, {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
