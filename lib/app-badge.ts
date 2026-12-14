// lib/app-badge.ts
// ホーム画面に置いたアプリ／管理画面のアイコンに出す未読バッジ
// （Web App Badging API: navigator.setAppBadge / clearAppBadge）。
// 参加者・参加店・管理者の3役とも、チャットの未読合計が分かった
// タイミングでこの関数を呼ぶ。バッジは OS 側の表示なので、
// アプリを開いていない時でも「未読がある」とホーム画面で分かる。
// 対応環境: ホーム画面に追加した Web アプリ（iOS 16.4 以降）と
// Chromium 系ブラウザ。未対応の環境では何もしない（静かに諦める）。
// サーバー側の変更は無し — 既存の未読合計（totalUnread）をそのまま使う。

/** Badging API を持つ navigator の最小の形（標準の型定義には無いため）。 */
interface AppBadgeNavigator {
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
}

/**
 * ホーム画面アイコンのバッジを未読数に合わせる。
 * - 1件以上: その件数をバッジに出す
 * - 0件: バッジを消す
 * 件数は整数化し、負数や NaN は 0 として扱う。
 * 未対応の環境・失敗時は例外を出さず、何もしない。
 */
export function syncAppBadge(unreadCount: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & AppBadgeNavigator;
  if (typeof nav.setAppBadge !== 'function') return;
  const count = Number.isFinite(unreadCount)
    ? Math.max(0, Math.floor(unreadCount))
    : 0;
  try {
    if (count > 0) {
      void Promise.resolve(nav.setAppBadge(count)).catch(() => undefined);
    } else if (typeof nav.clearAppBadge === 'function') {
      void Promise.resolve(nav.clearAppBadge()).catch(() => undefined);
    } else {
      // clearAppBadge が無い環境では 0 をセットしても消える
      void Promise.resolve(nav.setAppBadge(0)).catch(() => undefined);
    }
  } catch {
    // バッジが付けられなくても画面は止めない
  }
}
