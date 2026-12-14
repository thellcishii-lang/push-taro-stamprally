// @vitest-environment jsdom
// 参加店チャットの会話画面のレイアウトテスト。
// 2026-12-06 の E2E 指摘（お客さん側と同じ）: 会話がページの流れの中に
// あり、発言が増えると入力欄が下がってしまう。会話は高さ固定の
// 縦並びにし、発言一覧だけが内部でスクロールして、入力欄は下部に
// 固定する。
// 2026-12-07 の E2E 指摘: 会話は一覧の下に差し込むのではなく、
// 全画面のトーク画面に切り替え、戻るボタンで一覧に戻る形にする。
// また、この画面は消込画面の重ね表示（iframe）の中で開かれるため、
// 特設サイト入口は埋め込み表示では通常リンクに切り替わり、
// iframe の入れ子を作らないことを守る。埋め込み表示ではハブ上部の
// 「←」（消込画面への戻り）も出さない。外へ出るのは重ね表示側の
// 右上「閉じる」だけ（トーク画面から一覧への戻るは残す）。
// 2026-12-07 の追加仕様: チャット用の一言（chatComment）の編集欄は
// ページ編集から切り離してこのハブの一覧画面に付けた。今の一言が
// 編集欄に出て、保存が exhibitor-me の PATCH で送られることを守る。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

const fakeUser = {
  uid: `exhibitor:${EVENT_ID}:shop1`,
  getIdToken: async () => 'fake-token',
};

vi.mock('firebase/auth', () => ({
  User: class {},
  onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => {
    cb(fakeUser);
    return () => {};
  },
}));

vi.mock('@/lib/firebase-client', () => ({ auth: {} }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID }),
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

const SUMMARY = {
  chat: { shopMode: 'paid', shopChatPrice: null, organizerShopEnabled: false },
  exhibitor: {
    id: 'shop1',
    name: 'テスト屋台',
    chatComment: '',
    chatActive: true,
  },
  inquiryAvailable: true,
  threads: [
    {
      id: 'th1',
      pairType: 'member-exhibitor',
      memberName: 'お客さんA',
      status: 'open',
      lastMessageText: 'お客さんの発言です',
      lastSender: 'member',
      lastMessageAt: '2026-12-06T10:00:00.000Z',
      unread: 0,
    },
  ],
  totalUnread: 0,
  roomAvailable: false,
  roomLastMessageText: '',
  roomLastMessageAt: '',
  organizerComment: '',
  siteEnabled: false,
};

// テストごとに特設サイト入口の有無を切り替える
let summarySiteEnabled = false;
// チャット用の一言（要約の exhibitor.chatComment）の現在値と、
// exhibitor-me への PATCH の記録（ひとこと保存のテスト用）
let summaryChatComment = '';
let exhibitorMePatches: Array<Record<string, unknown>> = [];

beforeEach(() => {
  summarySiteEnabled = false;
  summaryChatComment = '';
  exhibitorMePatches = [];
  // jsdom には scrollIntoView が無いので、行タップ時のスクロールを無効化
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/exhibitor-me')) {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(
            String(init.body ?? '{}'),
          ) as Record<string, unknown>;
          exhibitorMePatches.push(body);
          if (typeof body.chatComment === 'string') {
            summaryChatComment = body.chatComment;
          }
        }
        return jsonResponse({});
      }
      if (url.includes('/chat/exhibitor/threads/th1')) {
        return jsonResponse({
          messages: [
            {
              id: 'em1',
              sender: 'member',
              text: 'お客さんの発言です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:00:00.000Z',
            },
            {
              id: 'em2',
              sender: 'exhibitor',
              text: 'お店からの返信です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:01:00.000Z',
            },
          ],
        });
      }
      if (url.includes('/chat/exhibitor')) {
        return jsonResponse({
          ...SUMMARY,
          siteEnabled: summarySiteEnabled,
          exhibitor: { ...SUMMARY.exhibitor, chatComment: summaryChatComment },
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function renderPage() {
  const { default: ExhibitorChatPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ExhibitorChatPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

async function openConversation(container: HTMLElement) {
  const row = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('お客さんA'),
  );
  expect(row).toBeDefined();
  await act(async () => {
    row!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('参加店チャットの会話画面', () => {
  it('会話は高さ固定の縦並びで、一覧だけが内部スクロールし、入力欄は下部の固定枠にある', async () => {
    const { container, root } = await renderPage();
    // トーク一覧の行をタップして会話を開く
    await openConversation(container);

    const input = container.querySelector<HTMLInputElement>(
      'input[type="text"]',
    );
    expect(input).not.toBeNull();
    // 入力欄を含む会話セクション
    const section = input!.closest('section')!;
    expect(section).not.toBeNull();
    expect(section.style.display).toBe('flex');
    expect(section.style.flexDirection).toBe('column');

    const scroll =
      [...section.querySelectorAll<HTMLElement>('div')].find(
        (el) => el.style.overflowY === 'auto',
      ) ?? null;
    expect(scroll).not.toBeNull();
    expect(scroll!.style.minHeight).toBe('0');
    expect(scroll!.textContent).toContain('お客さんの発言です');
    expect(scroll!.textContent).toContain('お店からの返信です');
    expect(scroll!.contains(input)).toBe(false);

    let block: HTMLElement = input!;
    while (block.parentElement !== section) {
      block = block.parentElement!;
    }
    expect(block.style.flexShrink).toBe('0');
    await act(async () => root.unmount());
  });

  it('行を選ぶと全画面のトーク画面に切り替わり、戻るボタンで一覧に戻る', async () => {
    const { container, root } = await renderPage();
    // 一覧ではハブの見出し（h1）がある
    expect(container.querySelector('h1')).not.toBeNull();

    await openConversation(container);

    // トーク画面では一覧（h1・行）は消え、戻るボタンが出る
    expect(container.querySelector('h1')).toBeNull();
    const back = container.querySelector<HTMLButtonElement>(
      'button[aria-label="back"]',
    );
    expect(back).not.toBeNull();

    await act(async () => {
      back!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // 一覧に戻る
    expect(container.querySelector('h1')).not.toBeNull();
    const rowAgain = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('お客さんA'),
    );
    expect(rowAgain).toBeDefined();
    await act(async () => root.unmount());
  });
});

describe('ハブ上部の戻る矢印と埋め込み表示', () => {
  it('通常表示では消込画面への「←」リンクがある', async () => {
    const { container, root } = await renderPage();
    const link = container.querySelector(
      `a[aria-label="back"][href="/e/${EVENT_ID}/redeem"]`,
    );
    expect(link).not.toBeNull();
    await act(async () => root.unmount());
  });

  it('埋め込み表示（?embed=1）ではハブ上部の「←」を出さない', async () => {
    window.history.replaceState(null, '', '/?embed=1');
    const { container, root } = await renderPage();
    expect(
      container.querySelector(`a[href="/e/${EVENT_ID}/redeem"]`),
    ).toBeNull();
    await act(async () => root.unmount());
  });

  it('埋め込み表示でもトーク画面から一覧への戻るボタンは残る', async () => {
    window.history.replaceState(null, '', '/?embed=1');
    const { container, root } = await renderPage();
    await openConversation(container);
    const back = container.querySelector<HTMLButtonElement>(
      'button[aria-label="back"]',
    );
    expect(back).not.toBeNull();
    await act(async () => {
      back!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('h1')).not.toBeNull();
    await act(async () => root.unmount());
  });
});

describe('特設サイト入口と iframe の入れ子禁止', () => {
  it('通常表示ではボタンで、押すと特設サイトが重ねて開く', async () => {
    summarySiteEnabled = true;
    const { container, root } = await renderPage();
    const button = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('特設サイトを見る'),
    );
    expect(button).toBeDefined();
    expect(
      container.querySelector('a[href^="https://push-taro.com"]'),
    ).toBeNull();
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(
      `https://push-taro.com/stamprally/site/${EVENT_ID}?embed=1`,
    );
    await act(async () => root.unmount());
  });

  it('埋め込み表示（?embed=1）では入口が通常リンクになり、重ね表示は開かない', async () => {
    summarySiteEnabled = true;
    window.history.replaceState(null, '', '/?embed=1');
    const { container, root } = await renderPage();
    const link = container.querySelector(
      `a[href="https://push-taro.com/stamprally/site/${EVENT_ID}?embed=1"]`,
    );
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('特設サイトを見る');
    const button = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('特設サイトを見る'),
    );
    expect(button).toBeUndefined();
    expect(container.querySelector('iframe')).toBeNull();
    await act(async () => root.unmount());
  });
});

describe('チャット用の一言の編集欄', () => {
  function findCommentInput(container: HTMLElement) {
    return container.querySelector<HTMLInputElement>('input[maxlength="60"]');
  }

  async function setInputValue(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('今の一言がハブの一覧画面の編集欄に出る', async () => {
    summaryChatComment = '本日も営業中です';
    const { container, root } = await renderPage();
    expect(container.textContent).toContain('チャット用ひとこと');
    const input = findCommentInput(container);
    expect(input).not.toBeNull();
    expect(input?.value).toBe('本日も営業中です');
    await act(async () => root.unmount());
  });

  it('書き換えて保存すると exhibitor-me の PATCH で送られ、保存完了が出る', async () => {
    summaryChatComment = '';
    const { container, root } = await renderPage();
    const input = findCommentInput(container);
    expect(input).not.toBeNull();
    await setInputValue(input!, '新鮮な魚が入りました');
    const saveButton = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '保存',
    );
    expect(saveButton).toBeDefined();
    await act(async () => {
      saveButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(exhibitorMePatches).toEqual([
      { chatComment: '新鮮な魚が入りました' },
    ]);
    expect(container.textContent).toContain('ひとことを保存しました');
    // 保存後は要約の新しい値がそのまま編集欄に出る
    expect(findCommentInput(container)?.value).toBe('新鮮な魚が入りました');
    await act(async () => root.unmount());
  });
});

describe('参加店チャットのホーム画面バッジ', () => {
  it('要約の未読合計がホーム画面アイコンのバッジに反映される（0件なら消去）', async () => {
    const setAppBadge = vi.fn(async (_n?: number) => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    Object.defineProperty(window.navigator, 'setAppBadge', {
      value: setAppBadge,
      configurable: true,
    });
    Object.defineProperty(window.navigator, 'clearAppBadge', {
      value: clearAppBadge,
      configurable: true,
    });
    try {
      const { root } = await renderPage();
      // SUMMARY の totalUnread は 0 なので、バッジは消える側に倒れる
      expect(clearAppBadge).toHaveBeenCalled();
      expect(setAppBadge).not.toHaveBeenCalled();
      await act(async () => root.unmount());
    } finally {
      const nav = window.navigator as unknown as Record<string, unknown>;
      delete nav.setAppBadge;
      delete nav.clearAppBadge;
    }
  });
});
