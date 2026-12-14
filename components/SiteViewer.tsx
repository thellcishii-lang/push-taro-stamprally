'use client';

// components/SiteViewer.tsx
// ページをアプリの中で開く全画面オーバーレイ。
// 別タブや画面遷移にせず、呼び出し元の画面の上に重ねて出すことで、
// 「閉じる」1タップで元の画面（状態・スクロール位置そのまま）に
// 戻れるようにする。閉じると iframe ごとアンマウントされる。
// 既定は特設サイト（本家 push-taro.com 配信。本家側の
// frame-ancestors でこのアプリのオリジンからの埋め込みが
// 許可されている。管理画面のプレビューと同じ仕組み）。
// url を渡すと、アプリ内ページ（例：お店ページ）も同じ
// 重ね表示で開ける。
// 開く URL には埋め込みマーカー（?embed=1）を付ける。中で開かれた
// 画面はそれを検知して、ビューア入口を通常遷移に切り替える
// （iframe の入れ子禁止。lib/site-viewer.ts 参照）。
import { useEffect } from 'react';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { specialSiteUrl, withEmbedMarker } from '@/lib/site-viewer';

const ACCENT = '#8B5E34';

interface SiteViewerProps {
  eventId: string;
  locale: Locale;
  onClose: () => void;
  /**
   * 開く URL。省略時は特設サイト（specialSiteUrl(eventId)）。
   * アプリ内ページ（例：お店ページ）を開くときに指定する。
   */
  url?: string;
  /** ダイアログの見出し。省略時は「特設サイト」。 */
  title?: string;
}

export function SiteViewer({
  eventId,
  locale,
  onClose,
  url,
  title,
}: SiteViewerProps) {
  const heading = title ?? uiText(locale, 'siteViewerTitle');
  // 開いている間は背面の画面をスクロールさせない
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#ffffff',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 14px',
          borderBottom: '1px solid #e2e8f0',
          backgroundColor: '#ffffff',
          flexShrink: 0,
        }}
      >
        <span style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>
          {heading}
        </span>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: '7px 16px',
            fontSize: 13.5,
            fontWeight: 700,
            borderRadius: 999,
            border: `1px solid ${ACCENT}`,
            backgroundColor: '#ffffff',
            color: ACCENT,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          {uiText(locale, 'siteViewerClose')}
        </button>
      </div>
      <iframe
        src={withEmbedMarker(url ?? specialSiteUrl(eventId))}
        title={heading}
        style={{
          flex: 1,
          width: '100%',
          border: 'none',
          display: 'block',
          backgroundColor: '#ffffff',
        }}
      />
    </div>
  );
}
