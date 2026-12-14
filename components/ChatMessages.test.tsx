// @vitest-environment jsdom
// components/ChatMessages.test.tsx
// 発言の言語表示:
// - 投稿時に保存された閲覧者言語の翻訳があれば、吹き出しはその文を
//   そのまま出し、「翻訳」タップは出ない
// - その言語の翻訳が無い発言は原文を出し、「翻訳」タップが出る
//   （オンデマンド翻訳の受け皿として残す）
import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ChatMessages, type ChatMessageItem } from './ChatMessages';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function item(partial: Partial<ChatMessageItem>): ChatMessageItem {
  return {
    id: 'm1',
    mine: false,
    icon: '🏮',
    senderName: '主催者',
    text: '受付は9時からです',
    imageUrl: null,
    translations: {},
    ...partial,
  };
}

function render(
  messages: ChatMessageItem[],
  onSenderClick?: (message: ChatMessageItem) => void,
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ChatMessages
        locale="en"
        dict="ui"
        tone="dark"
        messages={messages}
        onTranslate={vi.fn(async () => null)}
        onSenderClick={onSenderClick}
      />,
    );
  });
  return container;
}

describe('ChatMessages（発言の言語表示）', () => {
  it('閲覧者言語の翻訳が保存されていれば、その文をそのまま出す', () => {
    const container = render([
      item({ translations: { en: 'Reception opens at 9.' } }),
    ]);
    expect(container.textContent).toContain('Reception opens at 9.');
    expect(container.textContent).not.toContain('受付は9時からです');
    // もう自分の言語で出ているので「翻訳」タップは無い
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('翻訳が無い発言は原文を出し、「翻訳」タップが出る', () => {
    const container = render([item({ translations: {} })]);
    expect(container.textContent).toContain('受付は9時からです');
    expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
  });

  it('自分の発言も閲覧者言語の翻訳で出す', () => {
    const container = render([
      item({
        mine: true,
        text: 'ありがとうございます',
        translations: { en: 'Thank you' },
      }),
    ]);
    expect(container.textContent).toContain('Thank you');
    expect(container.textContent).not.toContain('ありがとうございます');
  });

  it('画像だけの発言は翻訳タップを出さない', () => {
    const container = render([
      item({ text: '', imageUrl: 'https://example.com/chat.jpg' }),
    ]);
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });
});


describe('ChatMessages（発言者を押す）', () => {
  it('相手の名前を押すと友達申請の受け口へ渡る', () => {
    const onSenderClick = vi.fn();
    const container = render([item({})], onSenderClick);
    const nameButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === '主催者',
    );
    act(() => nameButton?.click());
    expect(onSenderClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'm1' }),
    );
  });
});
