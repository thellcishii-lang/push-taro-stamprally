// @vitest-environment jsdom
// components/MemberFriendsPanel.test.tsx
// 友達追加画面の友達欄: 自分の QR、画面内読み取り、申請の承諾・辞退、
// 左スワイプで削除ボタン。
import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MemberFriendsPanel,
  type MemberBlockedViewItem,
  type MemberFriendViewItem,
} from './MemberFriendsPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <span data-qr-value={value} />
  ),
}));

vi.mock('@/components/MemberFriendQrScanner', () => ({
  MemberFriendQrScanner: ({
    onCode,
  }: {
    onCode: (code: string) => void;
  }) => (
    <button type="button" onClick={() => onCode('scanned-code')}>
      画面内QR読み取り
    </button>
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
const blocked: MemberBlockedViewItem = {
  otherMemberId: 'd'.repeat(64),
  otherName: 'Dさん',
  otherIconUrl: null,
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
    onUnblockMember: vi.fn(),
    onScanFriendCode: vi.fn(),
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
        blockedMembers={[blocked]}
        busy={false}
        {...callbacks}
      />,
    );
  });
  return { container, root, callbacks };
}

function buttonByText(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === text,
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('MemberFriendsPanel', () => {
  it('友達追加画面では自分の QR と画面内読み取りを最初から出す', () => {
    const { container, root, callbacks } = render();
    expect(
      container.querySelector('[data-qr-value]')?.getAttribute('data-qr-value'),
    ).toContain('/e/event-1/chat/friend?code=code-12345678901234567890');
    act(() => buttonByText(container, '画面内QR読み取り').click());
    expect(callbacks.onScanFriendCode).toHaveBeenCalledWith('scanned-code');
    act(() => root.unmount());
  });

  it('届いた申請を承諾・辞退できる', () => {
    const { container, root, callbacks } = render();
    act(() => buttonByText(container, '承諾').click());
    expect(callbacks.onRespondRequest).toHaveBeenCalledWith(
      request.otherMemberId,
      true,
      false,
    );
    act(() => buttonByText(container, '辞退').click());
    expect(callbacks.onRespondRequest).toHaveBeenCalledWith(
      request.otherMemberId,
      false,
      false,
    );
    act(() => root.unmount());
  });

  it('「この人をブロックする」にチェックして辞退するとブロック付きで送る', () => {
    const { container, root, callbacks } = render();
    const checkbox = [
      ...container.querySelectorAll('input[type="checkbox"]'),
    ].find((candidate) =>
      candidate.closest('label')?.textContent?.includes('この人をブロックする'),
    ) as HTMLInputElement;
    act(() => checkbox.click());
    act(() => buttonByText(container, '辞退').click());
    expect(callbacks.onRespondRequest).toHaveBeenCalledWith(
      request.otherMemberId,
      false,
      true,
    );
    act(() => root.unmount());
  });

  it('ブロック一覧から解除できる', () => {
    const { container, root, callbacks } = render();
    expect(container.textContent).toContain('ブロック一覧');
    expect(container.textContent).toContain('Dさん');
    act(() => buttonByText(container, '解除').click());
    expect(callbacks.onUnblockMember).toHaveBeenCalledWith(
      blocked.otherMemberId,
    );
    act(() => root.unmount());
  });

  it('友達行を左スワイプすると削除ボタンが出て削除できる', () => {
    const { container, root, callbacks } = render();
    const row = container.querySelector(
      '[data-testid="member-friend-row"]',
    ) as HTMLDivElement;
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
    act(() => root.unmount());
  });
});
