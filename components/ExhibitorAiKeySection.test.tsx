// @vitest-environment jsdom
// components/ExhibitorAiKeySection.test.tsx
// 自分専用AIキーの発行・失効エリアの表示確認:
// - 発行済みキーが無いときは空の案内が出る
// - 「AI連携URLを発行する」で連携URLだけが出て、「連携URLをコピー」で
//   コピーでき、コピーしたら表示が消える（発行前は出ない。
//   接続メッセージの予備表示は出ない）
// - 失効ボタンで失効APIが呼ばれる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

import ExhibitorAiKeySection from './ExhibitorAiKeySection';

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

async function renderSection(callApi: (path: string, init?: RequestInit) => Promise<unknown>) {
  await act(async () => {
    root.render(
      <ExhibitorAiKeySection
        eventId="event-1"
        locale="ja"
        callApi={callApi}
        kind="shop"
      />,
    );
  });
}

function findButton(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text),
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button as HTMLButtonElement;
}

describe('ExhibitorAiKeySection', () => {
  it('発行済みキーが無いときは空の案内が出る', async () => {
    const callApi = vi.fn(async () => ({ keys: [] }));
    await renderSection(callApi);
    expect(container.textContent).toContain('発行済みのキーはありません');
    expect(callApi).toHaveBeenCalledWith(
      '/api/events/event-1/exhibitor-ai-keys',
    );
  });

  it('発行すると連携URLだけが表示され、コピーしたら消える', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST')
        return { keyId: 'k1', connectToken: 'token-123' };
      return { keys: [] };
    });
    await renderSection(callApi);
    // 発行前は連携URLを出さない
    expect(container.textContent).not.toContain('/ai-connect/');
    await act(async () => {
      findButton('AI連携URLを発行する').click();
    });
    // 連携URLと注意書き（原文どおり）
    expect(container.textContent).toContain('AI連携URL');
    expect(container.textContent).toContain('/ai-connect/token-123');
    expect(container.textContent).toContain(
      '連携するAIにこのURLをコピーして渡して下さい。連携用URLは1度だけ開けるリンクで、発行から24時間で期限切れになります。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。',
    );
    // 接続メッセージの予備表示（説明文・見出し・本文・コピーボタン）は出ない
    expect(container.textContent).not.toContain('接続メッセージ');
    expect(container.textContent).not.toContain('URLを開けないAI');
    expect(container.textContent).not.toContain('文章をすべてコピー');
    expect(container.querySelector('textarea')).toBeNull();
    // コピーボタンは連携URLだけをコピーし、コピーしたら表示が消える
    await act(async () => {
      findButton('連携URLをコピー').click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/ai-connect\/token-123$/);
    expect(container.textContent).not.toContain('/ai-connect/token-123');
    expect(container.textContent).toContain('コピーしました');
  });

  it('失効ボタンで失効APIが呼ばれる', async () => {
    const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return { ok: true };
      return {
        keys: [
          {
            id: 'k1',
            label: '自分のAI',
            createdAt: '2026-12-13T00:00:00.000Z',
            lastUsedAt: null,
            revokedAt: null,
            revoked: false,
          },
        ],
      };
    });
    await renderSection(callApi);
    expect(container.textContent).toContain('自分のAI');
    await act(async () => {
      findButton('失効する').click();
    });
    expect(callApi).toHaveBeenCalledWith(
      '/api/events/event-1/exhibitor-ai-keys/k1',
      { method: 'DELETE' },
    );
  });
});
