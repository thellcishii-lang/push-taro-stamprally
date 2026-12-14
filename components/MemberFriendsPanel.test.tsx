// @vitest-environment jsdom
// components/MemberFriendsPanel.test.tsx
// 友達欄: QR 表示、申請の承諾、左スワイプで削除ボタン。
import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MemberFriendsPanel,
  type MemberFriendViewItem,
} from './MemberFriendsPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <span data-qr-value={value} />
  ),
}));

const friend: MemberFriendViewItem = {
  otherMemberId: 'b'.repeat(64),
  otherName: 'Bさん',
  otherIconUrl: null,
  status: 'accepted',
  outgoing: false,
  threadId: 'thread-1',
  updatedAt: '',
};
const request: MemberFriendViewItem = {
  otherMemberId: 'c'.repeat(64),
  otherName: 'Cさん',
  otherIconUrl: null,
  status: 'pending',
  outgoing: false,
  threadId: null,
  updatedAt: '',
};

function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const callbacks = {
    onToggleAcceptRequests: vi.fn(),
    onRespondRequest: vi.fn(),
    onDeleteFriend: vi.fn(),
  };
  act(() => {
    root.render(
      <MemberFriendsPanel
        locale="ja"
        eventId="event-1"
        registered
        acceptRequests={false}
        friendCode="code-12345678901234567890"
        friends={[friend]}
        friendRequests={[request]}
        outgoingFriendRequests={[]}
        threadPreviews={{}}
        busy={false}
        {...callbacks}
      />,
    );
  });
  return { container, callbacks };
}

function buttonByText(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === text,
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('MemberFriendsPanel', () => {
  it('友達追加ボタンで自分の QR を出す', () => {
    const { container } = render();
    expect(container.querySelector('[data-qr-value]')).toBeNull();
    act(() => buttonByText(container, '友達追加').click());
    expect(
      container.querySelector('[data-qr-value]')?.getAttribute('data-qr-value'),
    ).toContain('/e/event-1/chat/friend?code=code-12345678901234567890');
  });

  it('届いた申請を承諾できる', () => {
    const { container, callbacks } = render();
    act(() => buttonByText(container, '承諾').click());
    expect(callbacks.onRespondRequest).toHaveBeenCalledWith(
      request.otherMemberId,
      true,
    );
  });

  it('友達行を左スワイプすると削除ボタンが出て削除できる', () => {
    const { container, callbacks } = render();
    const row = container.querySelector(
      'a[href="/e/event-1/chat/member/thread-1"]',
    ) as HTMLAnchorElement;
    const touchStart = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(touchStart, 'clientX', { value: 200 });
    const touchEnd = new Event('pointerup', { bubbles: true });
    Object.defineProperty(touchEnd, 'clientX', { value: 100 });
    act(() => {
      row.dispatchEvent(touchStart);
      row.dispatchEvent(touchEnd);
    });
    expect(row.style.transform).toBe('translateX(-84px)');
    act(() => buttonByText(container, '削除').click());
    expect(callbacks.onDeleteFriend).toHaveBeenCalledWith(
      friend.otherMemberId,
    );
  });
});
