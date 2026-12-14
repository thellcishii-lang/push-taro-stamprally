// @vitest-environment jsdom
// オープンチャットの会話画面のレイアウトテスト。
// 2026-12-06 の E2E 指摘（1:1 会話画面と同じ）: 入力欄が画面の流れの
// 中にあり、発言が増えると下がってしまう。LINE と同じ作り（画面は
// 高さ固定の縦並び、発言一覧だけが内部スクロール、入力欄は常に
// 下部に固定）と、背景がトーク一覧（ハブ）と同じ黒であることを守る。
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';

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
  useParams: () => ({ eventId: EVENT_ID, roomId: 'site' }),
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
      if (url.includes('/chat/open/site')) {
        return jsonResponse({
          exhibitorName: null,
          messages: [
            {
              id: 'om1',
              name: '',
              senderName: '他の参加者',
              text: 'みんなの投稿です',
              imageUrl: null,
              translations: {},
              mine: false,
              createdAt: '2026-12-06T10:00:00.000Z',
            },
            {
              id: 'om2',
              name: '',
              senderName: '自分',
              text: '自分の投稿です',
              imageUrl: null,
              translations: {},
              mine: true,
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
  const { default: OpenChatRoomPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<OpenChatRoomPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('オープンチャット画面のレイアウト', () => {
  it('背景は黒で、発言一覧だけが内部スクロールし、入力欄は下部の固定枠にある', async () => {
    const { container, root } = await renderPage();
    const main = container.querySelector('main')!;
    expect(main).not.toBeNull();
    expect(main.style.backgroundColor).toBe('rgb(10, 10, 10)');
    expect(main.style.display).toBe('flex');
    expect(main.style.flexDirection).toBe('column');

    const scroll =
      [...main.querySelectorAll<HTMLElement>('div')].find(
        (el) => el.style.overflowY === 'auto',
      ) ?? null;
    expect(scroll).not.toBeNull();
    expect(scroll!.style.minHeight).toBe('0');
    expect(scroll!.textContent).toContain('みんなの投稿です');
    expect(scroll!.textContent).toContain('自分の投稿です');

    // 名前入力・メッセージ入力のどちらもスクロール領域の外にある
    const textInputs = container.querySelectorAll<HTMLInputElement>(
      'input[type="text"]',
    );
    expect(textInputs.length).toBeGreaterThan(0);
    for (const input of textInputs) {
      expect(scroll!.contains(input)).toBe(false);
      let block: HTMLElement = input;
      while (block.parentElement !== main) {
        block = block.parentElement!;
      }
      expect(block.style.flexShrink).toBe('0');
    }
    await act(async () => root.unmount());
  });

  it('黒背景で読める吹き出し色になる（相手は濃いグレー、自分はティール）', async () => {
    const { container, root } = await renderPage();
    const bubble = (text: string) =>
      [...container.querySelectorAll<HTMLElement>('div')].find(
        (el) => el.textContent === text && el.style.backgroundColor !== '',
      );
    expect(bubble('みんなの投稿です')?.style.backgroundColor).toBe(
      'rgb(38, 38, 38)',
    );
    expect(bubble('自分の投稿です')?.style.backgroundColor).toBe(
      'rgb(25, 184, 166)',
    );
    await act(async () => root.unmount());
  });
});
