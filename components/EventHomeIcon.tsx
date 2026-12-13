'use client';

// components/EventHomeIcon.tsx
// ラリーの入り口（参加者／参加店／主催者）の画面が、ホーム画面
// 追加用の manifest と apple-touch-icon を差し込むための共通処理。
// どの入り口からホーム画面に追加しても、そのラリーのアイコン
// （主催者が設定した event.appIconUrl）が反映されるようにする。
// - manifest は入り口ごとに start_url が違うため、URL を呼び出し側
//   が渡す（lib/event-manifest.ts の出し分けと対応）。
// - iOS は manifest のアイコンを見ないため、apple-touch-icon も
//   あわせて差し替える（既定の link があれば href だけ書き換え、
//   片付け時に元へ戻す）。
// 本体は useEventHomeIcon フック。JSX に置きたい画面向けに、
// 何も描かない EventHomeIcon 部品も用意する。
import { useEffect, useState } from 'react';

interface EventHomeIconOptions {
  /**
   * そのラリーのホーム画面アイコン URL。
   * - 文字列: その画像を使う
   * - null: 未設定と確定している（既定アイコンのままにする）
   * - undefined: 呼び出し側が持っていないので、公開 API から自分で取る
   */
  appIconUrl?: string | null;
  /** 差し込む manifest の URL。省略時は manifest を差し込まない。 */
  manifestHref?: string;
}

export function useEventHomeIcon(
  eventId: string,
  { appIconUrl, manifestHref }: EventHomeIconOptions,
) {
  const [fetchedIconUrl, setFetchedIconUrl] = useState<string | null>(null);

  // appIconUrl が渡されていない入り口（参加店・主催者）は公開 API から取る
  useEffect(() => {
    if (!eventId || appIconUrl !== undefined) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/public`);
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const url = (data as { event?: { appIconUrl?: unknown } } | null)?.event
          ?.appIconUrl;
        if (!cancelled && typeof url === 'string' && url) {
          setFetchedIconUrl(url);
        }
      } catch {
        // 取れなくても画面は止めない（既定アイコンのままになる）
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId, appIconUrl]);

  const iconUrl = appIconUrl !== undefined ? appIconUrl : fetchedIconUrl;

  // manifest の差し込み（同じ URL が既に差さっていれば二重に足さない）
  useEffect(() => {
    if (!manifestHref) return;
    const existing = document.querySelector<HTMLLinkElement>(
      'link[rel="manifest"]',
    );
    if (existing && existing.getAttribute('href') === manifestHref) return;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = manifestHref;
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, [manifestHref]);

  // apple-touch-icon の差し替え（iOS のホーム画面追加はこちらを見る）
  useEffect(() => {
    if (!iconUrl) return;
    const existing = document.querySelector<HTMLLinkElement>(
      'link[rel="apple-touch-icon"]',
    );
    if (existing) {
      const previous = existing.getAttribute('href');
      existing.setAttribute('href', iconUrl);
      return () => {
        if (previous) existing.setAttribute('href', previous);
      };
    }
    const link = document.createElement('link');
    link.rel = 'apple-touch-icon';
    link.href = iconUrl;
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, [iconUrl]);
}

/** 何も描かず、ホーム画面アイコンの差し込みだけを行う部品。 */
export function EventHomeIcon({
  eventId,
  appIconUrl,
  manifestHref,
}: { eventId: string } & EventHomeIconOptions) {
  useEventHomeIcon(eventId, { appIconUrl, manifestHref });
  return null;
}
