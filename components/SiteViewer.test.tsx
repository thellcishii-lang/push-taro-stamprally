// @vitest-environment jsdom
// アプリ内特設サイトビューアのテスト。
// - 特設サイトが iframe で開くこと（向き先は本家のサイト URL）
// - url / title を渡すと、アプリ内ページ（お店ページ等）も
//   同じ重ね表示で開けること
// - ヘッダーの「閉じる」で onClose が呼ばれ、呼び出し元へ戻れること
// - 開く URL には埋め込みマーカー（?embed=1）が付き、中の画面が
//   iframe 内であることを検知できること（入れ子禁止の仕組み）
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SiteViewer } from './SiteViewer';
import { useEmbeddedView } from '@/lib/site-viewer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function renderViewer(
  onClose: () => void,
  extra: { url?: string; title?: string } = {},
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(SiteViewer, {
        eventId: 'event-1',
        locale: 'ja',
        onClose,
        ...extra,
      }),
    );
  });
  return { container, root };
}

describe('SiteViewer', () => {
  it('特設サイトを iframe で開く（URL には埋め込みマーカーが付く）', async () => {
    const { container, root } = await renderViewer(() => {});
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      'https://push-taro.com/stamprally/site/event-1?embed=1',
    );
    expect(container.textContent).toContain('特設サイト');
    await act(async () => {
      root.unmount();
    });
  });

  it('url と title を指定すると、そのページをその見出しで開く', async () => {
    const { container, root } = await renderViewer(() => {}, {
      url: '/e/event-1/exhibitors/shop1',
      title: 'お店ページを見る',
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      '/e/event-1/exhibitors/shop1?embed=1',
    );
    expect(iframe?.getAttribute('title')).toBe('お店ページを見る');
    expect(container.textContent).toContain('お店ページを見る');
    await act(async () => {
      root.unmount();
    });
  });

  it('「閉じる」を押すと onClose が呼ばれる', async () => {
    const onClose = vi.fn();
    const { container, root } = await renderViewer(onClose);
    const button = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === '閉じる',
    );
    expect(button).toBeDefined();
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => {
      root.unmount();
    });
  });
});

function EmbeddedProbe() {
  const embedded = useEmbeddedView();
  return React.createElement('p', null, embedded ? 'embedded' : 'top-level');
}

describe('useEmbeddedView（iframe 内表示の検知）', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  async function renderProbe() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(EmbeddedProbe));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return { container, root };
  }

  it('マーカー付き URL では埋め込み扱いになる', async () => {
    window.history.replaceState(null, '', '/?embed=1');
    const { container, root } = await renderProbe();
    expect(container.textContent).toBe('embedded');
    await act(async () => {
      root.unmount();
    });
  });

  it('マーカーが無ければ通常扱いになる', async () => {
    window.history.replaceState(null, '', '/');
    const { container, root } = await renderProbe();
    expect(container.textContent).toBe('top-level');
    await act(async () => {
      root.unmount();
    });
  });
});
