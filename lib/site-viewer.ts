// lib/site-viewer.ts
// アプリ内特設サイトビューア（components/SiteViewer.tsx）が開く
// 特設サイトの URL を組み立てる。
// 特設サイトは本家（push-taro.com）が配信する。管理画面のサイト編集
// （app/event-admin/[eventId]/site/pages）と同じ向き先を使う。
import { useEffect, useState } from 'react';
import { specialSiteUrl as buildSpecialSiteUrl } from './special-site';

/** 特設サイト（本家配信）の URL。定義は lib/special-site.ts が正本。 */
export function specialSiteUrl(eventId: string): string {
  return buildSpecialSiteUrl(eventId);
}

// ---------------------------------------------------------------------------
// 埋め込みマーカー（iframe の入れ子禁止）
// SiteViewer は開く URL に ?embed=1 を付ける。ビューアの中で開かれた
// 画面は、自分が iframe の中であることを検知したら、ビューアを
// 開く入口を「同じ iframe 内の通常遷移リンク」に切り替える。
// これで iframe の中にもう1枚 iframe ができる二重の重ね表示を防ぐ
// （2026-12-06 石井さん指定: オーバーレイの中は画面遷移だけで完結し、
//   閉じるは親側の右上ボタンで消込画面に戻る）。
// 検知は2通り: URL のマーカー（?embed=1）か、実際に iframe 内に
// 表示されているか（window.self !== window.top）。

/** URL に埋め込みマーカー（?embed=1）を付ける（純粋関数）。 */
export function withEmbedMarker(url: string): string {
  if (/[?&]embed=/.test(url)) return url;
  const hashIndex = url.indexOf('#');
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}embed=1${hash}`;
}

/** クエリ文字列に埋め込みマーカーがあるか（純粋関数）。 */
export function parseEmbedMarker(search: string | null | undefined): boolean {
  if (!search) return false;
  try {
    return new URLSearchParams(search).get('embed') === '1';
  } catch {
    return false;
  }
}

/**
 * この画面がビューア（iframe）の中で表示されているかを返すフック。
 * マーカー付き URL で開かれた場合と、実際に iframe 内にいる場合の
 * どちらでも true になる。判定できなければ false（従来どおり
 * 重ね表示の入口を出す）。
 */
export function useEmbeddedView(): boolean {
  const [embedded, setEmbedded] = useState(false);
  useEffect(() => {
    try {
      if (
        parseEmbedMarker(window.location.search) ||
        window.self !== window.top
      ) {
        setEmbedded(true);
      }
    } catch {
      // 判定に失敗しても通常の入口表示は止めない
    }
  }, []);
  return embedded;
}
