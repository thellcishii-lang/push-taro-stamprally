// @vitest-environment jsdom
// app/e/[eventId]/chat/page.test.tsx
// チャット入口は友達追加の帯だけを上部に出し、友達との会話は
// トーク一覧の行として出すことを守る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const EVENT_ID = 'event-1';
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
  useParams: () => ({ eventId: EVENT_ID }),
}));

vi.mock('@/lib/external-return', () => ({
  useExternalReturnBack: () => ({ href: `/e/${EVENT_ID}` }),
}));

vi.mock('@/lib/site-viewer', () => ({
  specialSiteUrl: (eventId: string) => `/stamprally/site/${eventId}`,
  useEmbeddedView: () => false,
  withEmbedMarker: (url: string) => url,
}));

vi.mock('@/lib/app-badge', () => ({
  syncAppBadge: () => {},
}));

vi.mock('@/components/SiteViewer', () => ({
  SiteViewer: () => null,
}));

vi.mock('@/components/ChatIconPicker', () => ({
  ChatIconPicker: () => <div>アイコン設定</div>,
}));

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes(`/api/events/${EVENT_ID}/chat`)) {
        return jsonResponse({
          visible: true,
          registered: true,
          chat: {
            inquiryEnabled: false,
            openEnabled: false,
            shopOpenEnabled: false,
          },
          threads: [],
          memberThreads: [
            {
              id: 'thread-1',
              otherMemberId: 'b'.repeat(64),
              otherName: 'Bさん',
              otherIconUrl: null,
              lastMessageText: 'こんにちは',
              lastSenderMemberId: 'b'.repeat(64),
              lastMessageAt: '2026-12-19T10:00:00.000Z',
              unread: 1,
            },
          ],
          friendSettings: {
            acceptRequests: false,
            friendCode: 'code-12345678901234567890',
          },
          friends: [
            {
              otherMemberId: 'b'.repeat(64),
              otherName: 'Bさん',
              otherIconUrl: null,
              status: 'accepted',
              outgoing: false,
              threadId: 'thread-1',
              updatedAt: '2026-12-19T10:00:00.000Z',
            },
            {
              otherMemberId: 'd'.repeat(64),
              otherName: 'Dさん',
              otherIconUrl: null,
              status: 'accepted',
              outgoing: false,
              threadId: 'thread-2',
              updatedAt: '2026-12-19T09:00:00.000Z',
            },
          ],
          friendRequests: [],
          outgoingFriendRequests: [],
          friendRequestCount: 1,
          totalUnread: 2,
          shops: [],
          siteRoom: {
            roomId: 'site',
            available: false,
            lastMessageText: '',
            lastMessageAt: '',
          },
          organizerComment: '',
          organizerIconUrl: null,
          myIconUrl: null,
          siteEnabled: false,
          blockedMembers: [],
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
  const { default: ChatHomePage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ChatHomePage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('チャット入口', () => {
  it('上部は友達追加の帯で、友達との会話はトーク一覧の行に出る', async () => {
    const { container, root } = await renderPage();

    const band = container.querySelector(
      'a[href="/e/event-1/chat/friend-add"]',
    );
    expect(band).not.toBeNull();
    expect(band?.textContent).toContain('友達追加');
    expect(band?.textContent).toContain('1');
    expect(container.textContent).not.toContain('友達申請を受け付ける');

    expect(
      container.querySelector('a[href="/e/event-1/chat/member/thread-1"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('Bさん');
    expect(container.textContent).toContain('こんにちは');
    expect(
      container.querySelector('a[href="/e/event-1/chat/member/thread-2"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('Dさん');

    await act(async () => root.unmount());
  });
});
