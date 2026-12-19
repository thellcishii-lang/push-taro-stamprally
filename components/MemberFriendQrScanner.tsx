'use client';

// components/MemberFriendQrScanner.tsx
// 友達追加画面の画面内 QR 読み取り。入場 QR と同じ html5-qrcode の
// 作法でカメラを起動し、友達 QR だけを接続処理へ渡す。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { parseMemberFriendQrCode } from '@/lib/member-friend-qr';

const READER_ID = 'member-friend-qr-reader';

export function MemberFriendQrScanner({
  locale,
  eventId,
  disabled,
  onCode,
}: {
  locale: Locale;
  eventId: string;
  disabled: boolean;
  onCode: (code: string) => void | Promise<void>;
}) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const handledRef = useRef(false);
  const [scanning, setScanning] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const stopScanner = useCallback(async () => {
    const scanner = scannerRef.current;
    if (scanner) {
      try {
        if (scanner.isScanning) await scanner.stop();
        scanner.clear();
      } catch {
        // 停止失敗は無視する
      }
      scannerRef.current = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopScanner();
    };
  }, [stopScanner]);

  const startScanner = async () => {
    if (disabled || scanning) return;
    handledRef.current = false;
    setErrorMessage('');
    try {
      const scanner = new Html5Qrcode(READER_ID);
      scannerRef.current = scanner;
      setScanning(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decodedText) => {
          if (handledRef.current) return;
          handledRef.current = true;
          await stopScanner();
          const code = parseMemberFriendQrCode(decodedText, eventId);
          if (!code) {
            setErrorMessage(uiText(locale, 'friendInvalidQr'));
            return;
          }
          await onCode(code);
        },
        () => {},
      );
    } catch (error) {
      scannerRef.current = null;
      setScanning(false);
      const err = error as { name?: string; message?: string };
      if (
        err?.name === 'NotAllowedError' ||
        (err?.message ?? '').includes('Permission')
      ) {
        setErrorMessage(uiText(locale, 'friendCameraDenied'));
      } else if (err?.name === 'NotFoundError') {
        setErrorMessage(uiText(locale, 'friendCameraNotFound'));
      } else {
        setErrorMessage(uiText(locale, 'friendCameraFailed'));
      }
    }
  };

  return (
    <div>
      {!scanning && (
        <div
          aria-hidden="true"
          style={{
            position: 'relative',
            marginTop: 10,
            height: 180,
            borderRadius: 14,
            backgroundColor: '#101828',
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.055) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.055) 1px, transparent 1px)',
            backgroundSize: '26px 26px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: 84,
              height: 84,
              border: '2px dashed rgba(255, 255, 255, 0.5)',
              borderRadius: 10,
            }}
          />
          <p
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 10,
              fontSize: 12,
              color: 'rgba(255, 255, 255, 0.8)',
              textAlign: 'center',
              margin: 0,
              padding: '0 16px',
            }}
          >
            {uiText(locale, 'friendScanHint')}
          </p>
        </div>
      )}
      <div
        id={READER_ID}
        data-testid="member-friend-qr-reader"
        style={{
          width: '100%',
          marginTop: scanning ? 10 : 0,
          borderRadius: 12,
          overflow: 'hidden',
        }}
      />
      {!scanning ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => void startScanner()}
          style={{
            width: '100%',
            marginTop: 12,
            padding: '11px 12px',
            borderRadius: 12,
            border: 'none',
            backgroundColor: '#19b8a6',
            color: '#ffffff',
            fontSize: 14,
            fontWeight: 800,
            cursor: disabled ? 'default' : 'pointer',
            opacity: disabled ? 0.6 : 1,
          }}
        >
          {uiText(locale, 'friendScanStart')}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void stopScanner()}
          style={{
            width: '100%',
            marginTop: 12,
            padding: '11px 12px',
            borderRadius: 12,
            border: '1px solid #404040',
            backgroundColor: '#171717',
            color: '#f5f5f5',
            fontSize: 14,
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          {uiText(locale, 'friendScanStop')}
        </button>
      )}
      {errorMessage && (
        <p
          role="alert"
          style={{ fontSize: 13, color: '#f87171', margin: '10px 0 0' }}
        >
          {errorMessage}
        </p>
      )}
    </div>
  );
}
