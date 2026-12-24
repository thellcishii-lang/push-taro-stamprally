// @vitest-environment jsdom
// components/ExhibitorAiKeySection.test.tsx
// 自分専用AIキーの発行・失効エリアの表示確認:
// - 発行済みキーが無いときは空の案内が出る
// - 発行すると接続URL（主）と接続メッセージ（予備）が一度だけ出て、
//   接続URLをワンタップでコピーできる（発行前は出ない）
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

  it('発行すると接続URLと接続メッセージが表示される', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const callApi = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return { keyId: 'k1', key: 'secret-key' };
      return { keys: [] };
    });
    await renderSection(callApi);
    // 発行前は接続URLを出さない
    expect(container.textContent).not.toContain('/ai-connect/');
    await act(async () => {
      findButton('キーを発行する').click();
    });
    // 主: 実キー入りの接続URLと注意書き
    expect(container.textContent).toContain('AIへの接続URL');
    expect(container.textContent).toContain('/ai-connect/secret-key');
    expect(container.textContent).toContain(
      'このURLはキーそのものです。他の人に渡さないでください',
    );
    // 予備: 接続メッセージ
    const textarea = container.querySelector('textarea');
    expect(textarea?.value).toContain('X-AI-Key: secret-key');
    expect(textarea?.value).toContain('/ai-edit-guide');
    expect(textarea?.value).toContain('/api/ai/v1/me');
    // 大きなコピーボタンは接続URLだけをコピーする
    await act(async () => {
      findButton('接続URLをコピー').click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/ai-connect\/secret-key$/);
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
