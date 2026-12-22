// @vitest-environment jsdom
// components/PortalAddButton.test.tsx
// SMS 認証プロジェクト用の1タップ追加ボタンの表示確認。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const fakeUser = {
  uid: 'phone-uid-1',
  getIdToken: async () => 'test-token',
};

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({
  auth: {},
}));

const fetchState = vi.hoisted(() => ({
  portalAdded: false,
  addCalls: [] as string[],
}));

beforeEach(() => {
  fetchState.portalAdded = false;
  fetchState.addCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/portal/add')) {
        fetchState.addCalls.push(init?.method ?? 'GET');
      }
      const body = url.includes('/api/portal/add')
        ? init?.method === 'POST'
          ? {
              added: true,
              alreadyAdded: false,
              memberId: 'phone-hash-1',
              portalUrl:
                'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=phone-hash-1&added_destination=event-1',
            }
          : {
              registered: true,
              added: fetchState.portalAdded,
              memberId: 'phone-hash-1',
            }
        : {};
      return {
        ok: true,
        status: 200,
        json: async () => body,
      } as Response;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderButton(mode: 'registered' | 'unregistered') {
  const { PortalAddButton } = await import('./PortalAddButton');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      <PortalAddButton
        locale="ja"
        mode={mode}
        eventId="event-1"
        accent="#6d28d9"
        portalSessionUrl="https://push-taro.com/api/portal/session?link_product=stamprally&link_key=phone-hash-1"
      />,
    );
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return { container, root };
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('PortalAddButton（SMS）', () => {
  it('未追加では「マイポータルに追加」で、押すと追加APIを呼ぶ', async () => {
    const { container, root } = await renderButton('registered');
    const link = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(link).toBeTruthy();
    await click(link as Element);
    expect(fetchState.addCalls).toContain('POST');
    await act(async () => root.unmount());
  });

  it('追加済みでは「マイポータルに追加済み」で入口はキー付きURL', async () => {
    fetchState.portalAdded = true;
    const { container, root } = await renderButton('registered');
    expect(container.textContent).toContain('マイポータルに追加済み');
    const link = [...container.querySelectorAll('a')].find((a) =>
      (a.textContent || '').includes('マイポータルに追加済み'),
    );
    expect(link?.getAttribute('href')).toContain('link_key=phone-hash-1');
    await act(async () => root.unmount());
  });

  it('未登録では従来どおり「ポータルを開く」', async () => {
    const { container, root } = await renderButton('unregistered');
    expect(container.textContent).toContain('ポータルを開く');
    expect(container.textContent).not.toContain('マイポータルに追加');
    await act(async () => root.unmount());
  });
});
