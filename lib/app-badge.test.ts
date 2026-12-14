// lib/app-badge.test.ts
// ホーム画面アイコンの未読バッジ（syncAppBadge）のテスト。
// 約束:
// - 未読が1件以上なら、その件数を setAppBadge に渡す
// - 0件なら clearAppBadge で消す（無い環境では setAppBadge(0)）
// - 件数は整数化し、負数・NaN は 0 扱い
// - Badging API が無い環境では何もせず、例外も出さない
// - API が失敗（例外・拒否）しても呼び出し側に例外を伝えない
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncAppBadge } from './app-badge';

function stubNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  // Node の navigator に戻す（他のテストへ影響させない）
  stubNavigator({ userAgent: 'node' });
  vi.restoreAllMocks();
});

describe('syncAppBadge', () => {
  it('未読があれば件数をそのままバッジに出す', async () => {
    const setAppBadge = vi.fn(async (_n?: number) => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    stubNavigator({ setAppBadge, clearAppBadge });

    syncAppBadge(3);
    await Promise.resolve();

    expect(setAppBadge).toHaveBeenCalledTimes(1);
    expect(setAppBadge).toHaveBeenCalledWith(3);
    expect(clearAppBadge).not.toHaveBeenCalled();
  });

  it('未読が0ならバッジを消す', async () => {
    const setAppBadge = vi.fn(async (_n?: number) => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    stubNavigator({ setAppBadge, clearAppBadge });

    syncAppBadge(0);
    await Promise.resolve();

    expect(clearAppBadge).toHaveBeenCalledTimes(1);
    expect(setAppBadge).not.toHaveBeenCalled();
  });

  it('clearAppBadge が無い環境では setAppBadge(0) で消す', async () => {
    const setAppBadge = vi.fn(async (_n?: number) => undefined);
    stubNavigator({ setAppBadge });

    syncAppBadge(0);
    await Promise.resolve();

    expect(setAppBadge).toHaveBeenCalledTimes(1);
    expect(setAppBadge).toHaveBeenCalledWith(0);
  });

  it('小数・負数・NaN は整数化して 0 以上に丸める', async () => {
    const setAppBadge = vi.fn(async (_n?: number) => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    stubNavigator({ setAppBadge, clearAppBadge });

    syncAppBadge(2.9);
    syncAppBadge(-5);
    syncAppBadge(Number.NaN);
    await Promise.resolve();

    expect(setAppBadge).toHaveBeenCalledTimes(1);
    expect(setAppBadge).toHaveBeenCalledWith(2);
    expect(clearAppBadge).toHaveBeenCalledTimes(2);
  });

  it('Badging API が無い環境では何もしない', () => {
    stubNavigator({ userAgent: 'unsupported-browser' });
    expect(() => syncAppBadge(5)).not.toThrow();
    expect(() => syncAppBadge(0)).not.toThrow();
  });

  it('setAppBadge が同期的に例外を出しても伝播させない', () => {
    stubNavigator({
      setAppBadge: () => {
        throw new Error('not allowed');
      },
      clearAppBadge: () => {
        throw new Error('not allowed');
      },
    });
    expect(() => syncAppBadge(1)).not.toThrow();
    expect(() => syncAppBadge(0)).not.toThrow();
  });

  it('setAppBadge が拒否されても未処理の拒否にしない', async () => {
    stubNavigator({
      setAppBadge: async () => {
        throw new Error('rejected');
      },
      clearAppBadge: async () => {
        throw new Error('rejected');
      },
    });
    syncAppBadge(1);
    syncAppBadge(0);
    // 拒否が握りつぶされること（vitest の未処理拒否検出にも掛からない）
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
});
