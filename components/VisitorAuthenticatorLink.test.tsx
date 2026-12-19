// @vitest-environment jsdom
// components/VisitorAuthenticatorLink.test.tsx
// Authenticator 連携の入口（トグル＋モーダル）の表示確認。
// - 未連携: トグルはオフ、機種変更（復旧）の分岐が先に出る（未登録モード）
// - 連携済み: トグルはオン、復旧IDが出る
// - 連携は任意であり、状態取得に失敗してもオフ表示に倒れる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const fakeUser = {
  uid: 'visitor-uid-1',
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

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => fakeUser,
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: () => null,
}));

const fetchState = vi.hoisted(() => ({
  linked: false,
  recoveryId: null as string | null,
}));

beforeEach(() => {
  fetchState.linked = false;
  fetchState.recoveryId = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      const body = url.includes('/api/authenticator/status')
        ? { linked: fetchState.linked, recoveryId: fetchState.recoveryId }
        : url.includes('/api/authenticator/start')
          ? {
              recoveryId: '8KQ3Z-9W4MD',
              otpauthUri:
                'otpauth://totp/Push-taro%3A8KQ3Z-9W4MD?secret=JBSWY3DPEHPK3PXP&issuer=Push-taro&algorithm=SHA1&digits=6&period=30',
              secretBase32: 'JBSWY3DPEHPK3PXP',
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

async function renderLink(mode: 'registered' | 'unregistered') {
  const { VisitorAuthenticatorLink } = await import('./VisitorAuthenticatorLink');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<VisitorAuthenticatorLink locale="ja" mode={mode} />);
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

describe('VisitorAuthenticatorLink', () => {
  it('未連携ではトグルがオフで、引き継ぎ連携の入口が出る', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('機種変更にそなえる');
    expect(container.textContent).toContain('引き継ぎ連携');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    await act(async () => root.unmount());
  });

  it('未登録モードでトグルを押すと、機種変更（復旧）の分岐が先に出る', async () => {
    const { container, root } = await renderLink('unregistered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    expect(container.textContent).toContain('復旧ID');
    expect(container.textContent).toContain('引き継ぐと、前の端末では');
    await act(async () => root.unmount());
  });

  it('連携済みではトグルがオンで復旧IDが出る', async () => {
    fetchState.linked = true;
    fetchState.recoveryId = '8KQ3Z-9W4MD';
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    await act(async () => root.unmount());
  });
  it('同じスマホ用に、otpauth ディープリンクとセットアップキーが出る', async () => {
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    const openAppLink = [...container.querySelectorAll('a')].find((a) =>
      (a.getAttribute('href') || '').startsWith('otpauth://'),
    );
    expect(openAppLink).toBeTruthy();
    expect(openAppLink?.getAttribute('href')).toContain('secret=JBSWY3DPEHPK3PXP');
    expect(openAppLink?.textContent).toContain('Authenticatorアプリで開く');
    expect(container.textContent).toContain('セットアップキー');
    expect(container.textContent).toContain('JBSW Y3DP EHPK 3PXP');
    expect(container.textContent).toContain('8KQ3Z-9W4MD');
    await act(async () => root.unmount());
  });

});
