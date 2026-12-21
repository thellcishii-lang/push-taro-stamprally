// @vitest-environment jsdom
// components/MemberFriendQrScanner.test.tsx
// 画面内 QR 読み取り: 友達 QR は接続へ渡し、違う QR は案内を出す。
import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemberFriendQrScanner } from './MemberFriendQrScanner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

type ScanSuccess = (decodedText: string) => Promise<void> | void;

const scannerState = vi.hoisted(() => ({
  success: null as ScanSuccess | null,
  starts: 0,
  stops: 0,
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    isScanning = false;

    async start(
      _camera: unknown,
      _config: unknown,
      onSuccess: ScanSuccess,
    ) {
      scannerState.starts += 1;
      scannerState.success = onSuccess;
      this.isScanning = true;
    }

    async stop() {
      scannerState.stops += 1;
      this.isScanning = false;
    }

    clear() {}
  },
}));

function renderScanner(onCode = vi.fn()) {
  scannerState.success = null;
  scannerState.starts = 0;
  scannerState.stops = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <MemberFriendQrScanner
        locale="ja"
        eventId="event-1"
        disabled={false}
        onCode={onCode}
      />,
    );
  });
  return { container, root, onCode };
}

function buttonByText(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => (candidate.textContent ?? '').includes(text),
  );
  if (!button) throw new Error(`button not found: ${text}`);
  return button;
}

describe('MemberFriendQrScanner', () => {
  it('読み取り枠自体が開始ボタンで、押すとカメラが起動し友達 QR のコードを渡す', async () => {
    const { container, root, onCode } = renderScanner();
    expect(
      container.querySelector('[data-testid="member-friend-qr-reader"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain('相手の友達QRを枠の中に入れてください');

    await act(async () => {
      buttonByText(container, 'カメラで読み取る').click();
    });
    expect(scannerState.starts).toBe(1);
    expect(container.textContent).toContain('読み取りを止める');

    await act(async () => {
      await scannerState.success?.(
        'https://push-taro.example/e/event-1/chat/friend?code=Abc_123-XYZ_45678901234567890',
      );
    });
    expect(onCode).toHaveBeenCalledWith('Abc_123-XYZ_45678901234567890');
    expect(scannerState.stops).toBe(1);
    await act(async () => root.unmount());
  });

  it('友達 QR でないものは接続せず案内を出す', async () => {
    const { container, root, onCode } = renderScanner();
    await act(async () => {
      buttonByText(container, 'カメラで読み取る').click();
    });
    await act(async () => {
      await scannerState.success?.('https://example.com/not-a-friend');
    });
    expect(onCode).not.toHaveBeenCalled();
    expect(container.textContent).toContain('QRコードが正しくありません');
    expect(container.textContent).toContain('カメラで読み取る');
    await act(async () => root.unmount());
  });
});
