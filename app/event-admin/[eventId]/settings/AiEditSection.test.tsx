// @vitest-environment jsdom
// app/event-admin/[eventId]/settings/AiEditSection.test.tsx
// 主催者のAI編集連携セクションの表示確認:
// - 「AI連携URLを発行する」で連携URLと接続メッセージ（キー入り）が
//   並んで出る（発行前は出ない）
// - 「連携URLをコピー」でURLだけ消えて接続メッセージは予備として残り、
//   「接続メッセージをコピー」でメッセージ全文がコピーされて消える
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
  it('発行すると連携URLと接続メッセージが表示され、コピーした側だけ消える', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const callApi = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST')
        return { connectToken: 'token-123', key: 'issued-key-123' };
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
      '連携するAIにこのURLをコピーして渡して下さい。連携用URLは1度だけ開けるリンクで、発行から24時間で期限切れになります。コピーしたら表示されなくなります。くれぐれも、他の人には渡さないで下さい。',
    );
    // 接続メッセージの予備表示（説明文・見出し・本文・コピーボタン）も出る
    expect(container.textContent).toContain(
      'URLを開けないAIには、下の接続メッセージをコピーして貼ってください。',
    );
    expect(container.textContent).toContain('AIへの接続メッセージ');
    const pre = container.querySelector('pre');
    expect(pre?.textContent).toContain('/ai-edit-guide');
    expect(pre?.textContent).toContain('- プロジェクトID: event-1');
    expect(pre?.textContent).toContain('/api/ai/v1/events/event-1');
    expect(pre?.textContent).toContain(
      '/api/ai/v1/events/event-1/setup-status',
    );
    expect(pre?.textContent).toContain('- AI編集キー: issued-key-123');
    expect(pre?.textContent).toContain('X-AI-Key: issued-key-123');
    expect(pre?.textContent).toContain(
      'はじめの進め方（ガイド付きセットアップ）',
    );
    // 連携URLをコピーしたらURLの表示だけ消え、メッセージは残る
    await act(async () => {
      findButton('連携URLをコピー').click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/\/ai-connect\/token-123$/);
    expect(container.textContent).not.toContain('/ai-connect/token-123');
    expect(container.textContent).toContain('コピーしました');
    expect(container.querySelector('pre')?.textContent).toContain(
      'X-AI-Key: issued-key-123',
    );
    // 接続メッセージをコピーしたら全文がコピーされて表示が消える
    await act(async () => {
      findButton('接続メッセージをコピー').click();
    });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText.mock.calls[1][0]).toContain(
      '- プロジェクトID: event-1',
    );
    expect(writeText.mock.calls[1][0]).toContain(
      'X-AI-Key: issued-key-123',
    );
    expect(container.querySelector('pre')).toBeNull();
    expect(container.textContent).not.toContain('issued-key-123');
  });
});
