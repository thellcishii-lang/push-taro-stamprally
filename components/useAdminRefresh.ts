'use client';

// components/useAdminRefresh.ts
// 管理画面を開いたまま端末側で登録・配信のテストをしても、画面へ
// 戻った時点で購読者数や配信履歴が最新になるよう、表示復帰
// （visibilitychange）とフォーカス復帰で再取得する。
// 管理画面はマウント時にしか取得しないため、これが無いと開きっぱなしの
// 画面は古い件数のままになる（2026-12-22 実機指摘）。
import { useEffect, useRef } from 'react';

export function useAdminRefresh(refresh: () => void): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let lastRunAt = 0;
    const run = () => {
      const now = Date.now();
      // visibilitychange と focus は続けて発火するため、短時間の重複は1回に寄せる。
      if (now - lastRunAt < 1000) return;
      lastRunAt = now;
      refreshRef.current();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', run);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', run);
    };
  }, []);
}
