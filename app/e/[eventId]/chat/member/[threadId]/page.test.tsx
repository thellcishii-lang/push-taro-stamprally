// @vitest-environment jsdom
// 参加者同士の 1:1 会話画面のテスト。
// - 相手の名前がヘッダーに出て、相手の発言は左・自分は右に出る
// - 画面の作りは問い合わせの会話画面と同じ（黒背景・高さ固定・
//   発言一覧だけが内部スクロール）
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const EVENT_ID = 'S4G1nGh3lnmlgJEPC3W2';
const THREAD_ID = 'thread-member-1';
const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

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
      if (url.includes(`/api/member-chat/threads/${THREAD_ID}`)) {
        return jsonResponse({
          thread: {
            id: THREAD_ID,
            otherMemberId: OTHER,
            otherName: '相手の名前',
            otherIconUrl: null,
            lastMessageText: '',
            lastSenderMemberId: OTHER,
            lastMessageAt: '',
            unread: 0,
            sharedEventIds: [EVENT_ID],
          },
          messages: [
            {
              id: 'm1',
              senderMemberId: OTHER,
              text: '相手からの発言です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-08T10:00:00.000Z',
            },
            {
              id: 'm2',
              senderMemberId: ME,
              text: '自分の発言です',
              imageUrl: null,
              translations: {},
              createdAt: '2026-12-08T10:01:00.000Z',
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
  const { default: MemberChatThreadPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<MemberChatThreadPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('参加者同士の 1:1 会話画面', () => {
  it('ヘッダーに相手の名前が出て、発言が左右に分かれる', async () => {
    const { container, root } = await renderPage();
    const main = container.querySelector('main')!;
    expect(main.textContent).toContain('相手の名前');
    const scroll = [...main.querySelectorAll<HTMLElement>('div')].find(
      (el) => el.style.overflowY === 'auto',
    );
    expect(scroll).toBeDefined();
    expect(scroll!.textContent).toContain('相手からの発言です');
    expect(scroll!.textContent).toContain('自分の発言です');
    // 戻り先は来たラリーのハブ
    const back = container.querySelector<HTMLAnchorElement>(
      `a[href="/e/${EVENT_ID}/chat"]`,
    );
    expect(back).not.toBeNull();
    await act(async () => root.unmount());
  });

  it('背景は黒で、画面は高さ固定の縦並びになる', async () => {
    const { container, root } = await renderPage();
    const main = container.querySelector('main')!;
    expect(main.style.backgroundColor).toBe('rgb(10, 10, 10)');
    expect(main.style.display).toBe('flex');
    expect(main.style.flexDirection).toBe('column');
    await act(async () => root.unmount());
  });
});
