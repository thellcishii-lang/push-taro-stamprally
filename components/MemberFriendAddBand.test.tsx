// @vitest-environment jsdom
// components/MemberFriendAddBand.test.tsx
// 友達追加の帯が友達追加画面へつながり、申請件数を出すことを守る。
import { describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemberFriendAddBand } from './MemberFriendAddBand';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('MemberFriendAddBand', () => {
  it('友達追加画面への帯として表示され、申請件数バッジが付く', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <MemberFriendAddBand locale="ja" eventId="event-1" requestCount={2} />,
      );
    });

    const band = container.querySelector(
      'a[href="/e/event-1/chat/friend-add"]',
    );
    expect(band).not.toBeNull();
    expect(band?.textContent).toContain('友達追加');
    expect(band?.textContent).toContain('QRの読み取り・申請の確認はこちら');
    expect(band?.textContent).toContain('2');
    act(() => root.unmount());
  });
});
