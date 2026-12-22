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

const fetchState = vi.hoisted(() => ({
  linked: false,
  recoveryId: null as string | null,
  portalAdded: false,
  addCalls: [] as string[],
  mergeResult: 'issued' as
    | 'issued'
    | 'merged'
    | 'not_linked'
    | 'wrong_direction',
  mergeCalls: [] as Record<string, unknown>[],
  portalSessionUrl:
    'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1' as
      | string
      | null,
}));

beforeEach(() => {
  fetchState.linked = false;
  fetchState.recoveryId = null;
  fetchState.portalAdded = false;
  fetchState.addCalls = [];
  fetchState.mergeResult = 'issued';
  fetchState.mergeCalls = [];
  fetchState.portalSessionUrl =
    'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/portal/add')) {
        fetchState.addCalls.push(init?.method ?? 'GET');
      }
      if (url.includes('/api/portal/merge-code')) {
        const reqBody = JSON.parse(String(init?.body ?? '{}'));
        fetchState.mergeCalls.push(reqBody);
        const mergeBody =
          fetchState.mergeResult === 'issued'
            ? { code: 'ABCD-2345', expiresAt: '2026-12-22T09:10:00.000Z' }
            : fetchState.mergeResult === 'merged'
              ? { merged: true, added: true }
              : { error: 'x', code: fetchState.mergeResult };
        const mergeOk =
          fetchState.mergeResult === 'issued' ||
          fetchState.mergeResult === 'merged';
        return {
          ok: mergeOk,
          status: mergeOk ? 200 : 400,
          json: async () => mergeBody,
        } as Response;
      }
      const body = url.includes('/api/portal/add')
        ? init?.method === 'POST'
          ? {
              added: true,
              alreadyAdded: false,
              memberId: 'member-1',
              portalUrl:
                'https://push-taro.com/api/portal/session?link_product=stamprally&link_key=member-1&added_destination=event-1',
            }
          : { registered: true, added: fetchState.portalAdded, memberId: 'member-1' }
        : url.includes('/api/authenticator/status')
        ? {
            linked: fetchState.linked,
            recoveryId: fetchState.recoveryId,
            portalSessionUrl: fetchState.portalSessionUrl,
          }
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
    root.render(<VisitorAuthenticatorLink locale="ja" mode={mode} eventId="event-1" />);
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
  it('未連携ではトグルがオフで、引き継ぎ・連携の入口が出る', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('引き継ぎ・連携');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    await act(async () => root.unmount());
  });

  it('共通ポータルへの入口は1つだけで、「共通ポータルとは？」で説明が開く', async () => {
    const { container, root } = await renderLink('registered');
    const portalLinks = [...container.querySelectorAll('a')].filter(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLinks).toHaveLength(1);
    expect(portalLinks[0].getAttribute('href')).toContain('link_key=member-1');
    expect(container.textContent).not.toContain('あなた専用の入口');
    const aboutButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('共通ポータルとは？'),
    );
    expect(aboutButton).toBeTruthy();
    await click(aboutButton as Element);
    expect(container.textContent).toContain('あなた専用の入口');
    expect(container.textContent).toContain('連携は任意です');
    await act(async () => root.unmount());
  });

  it('未登録モードでトグルを押すと、機種変更（復旧）の分岐が先に出る', async () => {
    const { container, root } = await renderLink('unregistered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    expect(container.textContent).toContain('復旧ID');
    expect(container.textContent).toContain('引き継ぐと、前の端末では使えなくなります');
    await act(async () => root.unmount());
  });

  it('連携済みではトグルがオンで復旧IDが出る', async () => {
    fetchState.linked = true;
    fetchState.recoveryId = '8KQ3Z-9W4MD';
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    expect(container.textContent).toContain('復旧IDをコピーして大切に保管してください。これが無いと、復旧出来ません');
    expect(container.textContent).toContain('両方を失くすと引き継げません');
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
    expect(container.textContent).toContain('Authenticatorアプリを開く');
    expect(container.textContent).toContain('アプリに出た6桁のコードをこの画面に入れる');
    expect(container.textContent).toContain('セットアップキー');
    expect(container.textContent).toContain('JBSW Y3DP EHPK 3PXP');
    expect(container.textContent).toContain('8KQ3Z-9W4MD');
    await act(async () => root.unmount());
  });

  it('iPhoneではパスワードアプリへの注意とセットアップキー案内が出る', async () => {
    const originalUa = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      configurable: true,
    });
    try {
      const { container, root } = await renderLink('registered');
      const toggle = container.querySelector('button[role="switch"]');
      await click(toggle as Element);
      for (let i = 0; i < 6; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
      }
      expect(container.textContent).toContain('「パスワード」アプリが開くことがあります');
      expect(container.textContent).toContain('セットアップキー');
      await act(async () => root.unmount());
    } finally {
      Object.defineProperty(navigator, 'userAgent', {
        value: originalUa,
        configurable: true,
      });
    }
  });

  it('連携完了では復旧IDの保存案内が大きく出る', async () => {
    const { container, root } = await renderLink('registered');
    const toggle = container.querySelector('button[role="switch"]');
    await click(toggle as Element);
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    const codeInput = container.querySelector(
      'input[autocomplete="one-time-code"]',
    ) as HTMLInputElement;
    expect(codeInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setter?.call(codeInput, '123456');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const linkButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '連携する',
    );
    expect(linkButton).toBeTruthy();
    await click(linkButton as Element);
    expect(container.textContent).toContain('復旧ID: 8KQ3Z-9W4MD');
    expect(container.textContent).toContain(
      '復旧IDをコピーして大切に保管してください。これが無いと、復旧出来ません',
    );
    expect(container.textContent).toContain('スクリーンショットを撮るか、メモに保存してください');
    await act(async () => root.unmount());
  });


  it('本人キー付き入口が取れない間は素のポータル URL を出さない（別会員を作らない）', async () => {
    fetchState.portalSessionUrl = null;
    const { container, root } = await renderLink('registered');
    const hrefs = [...container.querySelectorAll('a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).not.toContain('https://push-taro.com/api/portal/session');
    const portalLink = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLink?.getAttribute('href')).toBe('#');
    await act(async () => root.unmount());
  });

  it('未追加では「マイポータルに追加」で、押すと追加APIを呼ぶ', async () => {
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain(
      '追加すると、このプロジェクトの通知とチャットがマイポータルにまとまります',
    );
    expect(container.textContent).not.toContain('マイポータルに追加済み');
    const portalLink = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === 'マイポータルに追加',
    );
    expect(portalLink).toBeTruthy();
    await click(portalLink as Element);
    expect(fetchState.addCalls).toContain('POST');
    await act(async () => root.unmount());
  });

  it('追加済みでは「マイポータルに追加済み」で、入口はキー付きURL', async () => {
    fetchState.portalAdded = true;
    const { container, root } = await renderLink('registered');
    expect(container.textContent).toContain('マイポータルに追加済み');
    expect(container.textContent).toContain(
      'ホーム画面のポータルに入っていない場合は、下の「ポータルが分かれてしまったら」からまとめられます',
    );
    const portalLink = [...container.querySelectorAll('a')].find((a) =>
      (a.textContent || '').includes('マイポータルに追加済み'),
    );
    expect(portalLink?.getAttribute('href')).toContain('link_key=member-1');
    expect(portalLink?.getAttribute('href')).not.toContain('added_destination');
    await act(async () => root.unmount());
  });

  it('未登録ビューでは従来どおり「ポータルを開く」', async () => {
    const { container, root } = await renderLink('unregistered');
    expect(container.textContent).toContain('ポータルを開く');
    expect(container.textContent).not.toContain('マイポータルに追加');
    await act(async () => root.unmount());
  });

  it('登録済みでは「ポータルが分かれてしまったら」から統合コードを表示できる（逆向き）', async () => {
    const { container, root } = await renderLink('registered');
    const mergeButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('ポータルが分かれてしまったら'),
    );
    expect(mergeButton).toBeTruthy();
    expect(container.textContent).not.toContain('統合コードを表示');
    await click(mergeButton as Element);
    expect(container.textContent).toContain('統合コードを表示');
    // 予備の入力欄（ポータル側で出したコード用）も下に出る
    expect(
      container.querySelector('input[placeholder*="統合コード"]'),
    ).toBeTruthy();
    const issueButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '統合コードを表示',
    );
    await click(issueButton as Element);
    expect(fetchState.mergeCalls).toEqual([
      { eventId: 'event-1', action: 'issue' },
    ]);
    expect(container.textContent).toContain('ABCD-2345');
    expect(container.textContent).toContain('コピー');
    expect(container.textContent).toContain(
      'ホーム画面のマイポータルを開いて、設定（⚙）の「ポータルをまとめる」に貼ってください',
    );
    await act(async () => root.unmount());
  });

  it('未連携で統合コードを表示しようとすると、先に追加する案内が出る', async () => {
    fetchState.mergeResult = 'not_linked';
    const { container, root } = await renderLink('registered');
    const mergeButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('ポータルが分かれてしまったら'),
    );
    await click(mergeButton as Element);
    const issueButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '統合コードを表示',
    );
    await click(issueButton as Element);
    expect(container.textContent).toContain(
      '先に「マイポータルに追加」してから、統合コードを表示してください',
    );
    await act(async () => root.unmount());
  });

  it('アプリ発行コードを入力欄に入れると、ポータル側へ貼る案内が出る', async () => {
    fetchState.mergeResult = 'wrong_direction';
    const { container, root } = await renderLink('registered');
    const mergeButton = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent || '').includes('ポータルが分かれてしまったら'),
    );
    await click(mergeButton as Element);
    const codeInput = container.querySelector(
      'input[placeholder*="統合コード"]',
    ) as HTMLInputElement;
    expect(codeInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setter?.call(codeInput, 'ABCD-2345');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'まとめる',
    );
    await click(submitButton as Element);
    expect(fetchState.mergeCalls).toEqual([
      { eventId: 'event-1', code: 'ABCD-2345' },
    ]);
    expect(container.textContent).toContain(
      'このコードは、ホーム画面のマイポータルの設定（⚙）の「ポータルをまとめる」に貼ってください',
    );
    await act(async () => root.unmount());
  });

  it('未登録ビューでは統合コードの入口は出ない', async () => {
    const { container, root } = await renderLink('unregistered');
    expect(container.textContent).not.toContain('ポータルが分かれてしまったら');
    await act(async () => root.unmount());
  });
});
