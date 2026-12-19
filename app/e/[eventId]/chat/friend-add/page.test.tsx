// @vitest-environment jsdom
// app/e/[eventId]/chat/friend-add/page.test.tsx
// 友達追加画面に自分の QR、画面内読み取り、受付トグル、届いた申請、
// 友達一覧が集まっていることを守る。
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

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <span data-qr-value={value} />
  ),
}));

vi.mock('@/components/MemberFriendQrScanner', () => ({
  MemberFriendQrScanner: () => <div>カメラで読み取る</div>,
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
          registered: true,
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
              updatedAt: '',
            },
          ],
          friendRequests: [
            {
              otherMemberId: 'c'.repeat(64),
              otherName: 'Cさん',
              otherIconUrl: null,
              status: 'pending',
              outgoing: false,
              threadId: null,
              updatedAt: '',
            },
          ],
          outgoingFriendRequests: [],
          blockedMembers: [
            {
              otherMemberId: 'd'.repeat(64),
              otherName: 'Dさん',
              otherIconUrl: null,
              updatedAt: '',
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
  const { default: FriendAddPage } = await import('./page');
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<FriendAddPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { container, root };
}

describe('友達追加画面', () => {
  it('QR・読み取り・受付トグル・申請・友達一覧を1画面に出す', async () => {
    const { container, root } = await renderPage();

    expect(container.querySelector('h1')?.textContent).toBe('友達追加');
    expect(
      container.querySelector('a[href="/e/event-1/chat"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-qr-value]')?.getAttribute('data-qr-value'),
    ).toContain('/e/event-1/chat/friend?code=code-12345678901234567890');
    expect(container.textContent).toContain('カメラで読み取る');
    expect(container.textContent).toContain('友達申請を受け付ける');
    expect(container.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(container.textContent).toContain('Cさん');
    expect(container.textContent).toContain('承諾');
    expect(container.textContent).toContain('辞退');
    expect(container.textContent).toContain('この人をブロックする');
    expect(container.textContent).toContain('Bさん');
    expect(container.textContent).toContain('ブロック一覧');
    expect(container.textContent).toContain('Dさん');
    expect(container.textContent).toContain('解除');
    // 会話の行はトーク一覧側に出すため、友達一覧からは直接開かない
    expect(
      container.querySelector('a[href="/e/event-1/chat/member/thread-1"]'),
    ).toBeNull();

    await act(async () => root.unmount());
  });

  it('ブロック付き辞退とブロック解除を API へ送る', async () => {
    const { container, root } = await renderPage();
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    const buttonByText = (text: string) => {
      const button = [...container.querySelectorAll('button')].find(
        (candidate) => candidate.textContent === text,
      );
      if (!button) throw new Error(`button not found: ${text}`);
      return button;
    };

    const checkbox = [
      ...container.querySelectorAll('input[type="checkbox"]'),
    ].find((candidate) =>
      candidate.closest('label')?.textContent?.includes('この人をブロックする'),
    ) as HTMLInputElement;
    await act(async () => checkbox.click());
    await act(async () => buttonByText('辞退').click());
    const declineCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/api/member-friends/requests/'),
    );
    expect(declineCall).toBeDefined();
    expect(JSON.parse(String(declineCall?.[1]?.body))).toMatchObject({
      action: 'decline',
      block: true,
    });

    await act(async () => buttonByText('解除').click());
    const unblockCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/api/member-friends/blocks/'),
    );
    expect(unblockCall).toBeDefined();
    expect(unblockCall?.[1]?.method).toBe('DELETE');

    await act(async () => root.unmount());
  });
});
