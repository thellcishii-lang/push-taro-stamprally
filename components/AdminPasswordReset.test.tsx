// @vitest-environment jsdom
// 主催者ログインの「パスワードをお忘れですか」導線のテスト。
// - メールアドレス未入力では送信せず、入力を促す
// - 送信時は表示言語に合わせて Auth の言語を設定してから送る
//   （再設定メールがユーザーの言語で届くこと）
// - 成功時は登録有無に触れない中立な完了文、失敗時は汎用の失敗文
import { describe, it, vi, beforeEach, afterEach, expect } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AdminPasswordReset } from './AdminPasswordReset';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const mocks = vi.hoisted(() => ({
  sendPasswordResetEmail: vi.fn(),
  auth: { languageCode: null as string | null },
}));

vi.mock('firebase/auth', () => ({
  sendPasswordResetEmail: mocks.sendPasswordResetEmail,
}));

vi.mock('@/lib/firebase-client', () => ({ auth: mocks.auth }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mocks.sendPasswordResetEmail.mockReset();
  mocks.auth.languageCode = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderReset(ui: React.ReactElement) {
  await act(async () => {
    root.render(ui);
  });
}

async function clickTheButton() {
  const button = container.querySelector('button');
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
  });
}

describe('AdminPasswordReset', () => {
  it('日本語でリンクを表示する', async () => {
    await renderReset(<AdminPasswordReset locale="ja" email="" />);
    expect(container.textContent).toContain('パスワードをお忘れですか');
  });

  it('メールアドレス未入力では送信せず入力を促す', async () => {
    await renderReset(<AdminPasswordReset locale="ja" email="  " />);
    await clickTheButton();
    expect(mocks.sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      '先にメールアドレスを入力してください',
    );
  });

  it('送信時に Auth の言語を日本語へ設定し、中立な完了文を出す', async () => {
    let languageAtCall: string | null = null;
    mocks.sendPasswordResetEmail.mockImplementation(async () => {
      languageAtCall = mocks.auth.languageCode;
    });
    await renderReset(
      <AdminPasswordReset locale="ja" email="org@example.com" />,
    );
    await clickTheButton();
    expect(mocks.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendPasswordResetEmail).toHaveBeenCalledWith(
      mocks.auth,
      'org@example.com',
    );
    expect(languageAtCall).toBe('ja');
    expect(container.textContent).toContain(
      'パスワード再設定用のメールを送信しました',
    );
  });

  it('中国語表示では Auth の言語を zh-CN にする', async () => {
    let languageAtCall: string | null = null;
    mocks.sendPasswordResetEmail.mockImplementation(async () => {
      languageAtCall = mocks.auth.languageCode;
    });
    await renderReset(
      <AdminPasswordReset locale="zh" email="org@example.com" />,
    );
    expect(container.textContent).toContain('忘记密码了吗？');
    await clickTheButton();
    expect(languageAtCall).toBe('zh-CN');
  });

  it('送信に失敗したら汎用の失敗文を出す', async () => {
    mocks.sendPasswordResetEmail.mockRejectedValue(
      new Error('auth/network-request-failed'),
    );
    await renderReset(
      <AdminPasswordReset locale="ja" email="org@example.com" />,
    );
    await clickTheButton();
    expect(container.textContent).toContain(
      '送信に失敗しました。時間をおいて再度お試しください。',
    );
  });
});
