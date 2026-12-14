// @vitest-environment jsdom
// 参加者の 1:1 会話画面のレイアウトテスト。
// 2026-12-06 の E2E 指摘: 入力欄が画面の流れの中にあり、発言が増えると
// 入力欄が下に下がってしまう。LINE と同じ作り（画面は高さ固定の縦並び、
// 発言一覧だけが内部スクロール、入力欄は常に下部に固定）と、
// 背景がトーク一覧（ハブ）と同じ黒であることを守る。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';
const THREAD_ID = 'thread1';

const fakeUser = {
  uid: 'member1',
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

vi.mock('@/lib/visitor-session', () => ({
  ensureVisitorUser: async () => {},
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventId: EVENT_ID, threadId: THREAD_ID }),
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes(`/chat/threads/${THREAD_ID}`)) {
        return jsonResponse({
          thread: {
            id: THREAD_ID,
            pairType: 'member-organizer',
            exhibitorId: null,
            exhibitorName: null,
            memberName: 'テスト参加者',
            status: 'open',
          },
          messages: [
            {
              id: 'm1',
              sender: 'organizer',
              text: '主催者からの返信です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:00:00.000Z',
            },
            {
              id: 'm2',
              sender: 'member',
              text: '自分の発言です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-06T10:01:00.000Z',
            },
          ],
        });
      }
      return jsonResponse({});
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderPage() {
  const { default: ChatThreadPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ChatThreadPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

function findScrollContainer(main: HTMLElement): HTMLElement | null {
  return (
    [...main.querySelectorAll<HTMLElement>('div')].find(
      (el) => el.style.overflowY === 'auto',
    ) ?? null
  );
}

function findBubble(
  container: HTMLElement,
  text: string,
): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>('div')].find(
    (el) => el.textContent === text && el.style.backgroundColor !== '',
  );
}

describe('参加者 1:1 会話画面のレイアウト', () => {
  it('背景は黒で、画面は高さ固定の縦並び（flex column）になる', async () => {
    const { container, root } = await renderPage();
    const main = container.querySelector('main');
    expect(main).not.toBeNull();
    expect(main!.style.backgroundColor).toBe('rgb(10, 10, 10)');
    expect(main!.style.display).toBe('flex');
    expect(main!.style.flexDirection).toBe('column');
    await act(async () => root.unmount());
  });

  it('発言一覧だけが内部スクロールし、入力欄はその外（下部の固定枠）にある', async () => {
    const { container, root } = await renderPage();
    const main = container.querySelector('main')!;
    const scroll = findScrollContainer(main);
    expect(scroll).not.toBeNull();
    expect(scroll!.style.minHeight).toBe('0');
    expect(scroll!.textContent).toContain('主催者からの返信です');
    expect(scroll!.textContent).toContain('自分の発言です');

    const input = container.querySelector<HTMLInputElement>(
      'input[type="text"]',
    );
    expect(input).not.toBeNull();
    expect(scroll!.contains(input)).toBe(false);
    // 入力欄を含む、main 直下の枠は縮まない（= 常に下部に残る）
    let block: HTMLElement = input!;
    while (block.parentElement !== main) {
      block = block.parentElement!;
    }
    expect(block.style.flexShrink).toBe('0');
    await act(async () => root.unmount());
  });

  it('黒背景で読める吹き出し色になる（相手は濃いグレー、自分はティール）', async () => {
    const { container, root } = await renderPage();
    expect(
      findBubble(container, '主催者からの返信です')?.style.backgroundColor,
    ).toBe('rgb(38, 38, 38)');
    expect(findBubble(container, '自分の発言です')?.style.backgroundColor).toBe(
      'rgb(25, 184, 166)',
    );
    await act(async () => root.unmount());
  });
});
