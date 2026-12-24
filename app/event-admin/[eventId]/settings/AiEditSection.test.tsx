// @vitest-environment jsdom
// app/event-admin/[eventId]/settings/AiEditSection.test.tsx
// 主催者のAI編集連携セクションの表示確認:
// - 「AI連携URLを発行する」で連携URLだけが出る（発行前は出ない。
//   接続メッセージやキーは表示しない）
// - 「連携URLをコピー」でURLがコピーされて表示が消える
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

import { AiEditSection } from './AiEditSection';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function findButton(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text),
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button as HTMLButtonElement;
}

describe('AiEditSection', () => {
  it('発行すると連携URLだけが表示され、コピーしたら消える', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const callApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST')
        return { connectToken: 'token-123' };
      if (path.endsWith('/ai-edit-logs')) return { logs: [] };
      return { keys: [] };
    });
    await act(async () => {
      root.render(
        <AiEditSection eventId="event-1" locale="ja" callApi={callApi} />,
      );
    });
    // 発行前は連携URLを出さない
    expect(container.textContent).not.toContain('/ai-connect/');
    await act(async () => {
      findButton('AI連携URLを発行する').click();
    });
    // 連携URLと注意書き（原文どおり）
    expect(container.textContent).toContain('AI連携URL');
    expect(container.textContent).toContain('/ai-connect/token-123');
    expect(container.textContent).toContain(
      '連携するAIにこのURLをコピーして渡して下さい。連携用URLは、最初に開いてから30分以内なら何度でも開けます。発行から24時間以内に開いて下さい。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。',
    );
    // 接続メッセージやキーは表示しない（URLだけ）
    expect(container.textContent).not.toContain('接続メッセージ');
    expect(container.textContent).not.toContain('X-AI-Key');
    expect(container.querySelector('pre')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    // 連携URLをコピーしたらURLがコピーされて表示が消える
    await act(async () => {
      findButton('連携URLをコピー').click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/ai-connect\/token-123$/);
    expect(container.textContent).not.toContain('/ai-connect/token-123');
    expect(container.textContent).toContain('コピーしました');
  });
});
