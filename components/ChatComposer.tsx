'use client';

// components/ChatComposer.tsx
// チャットの入力欄（LINE 式）。下部バーに:
// - 「＋」ボタン: 開くとカメラ／写真の添付ボタンが出る
// - メッセージ入力
// - 送信ボタン
// 画像は選んだ時点でアップロードし、サムネイルを表示してから
// 送信する（送信時に本文と一緒に画像 URL を渡す）。
// 認証や送信先は画面ごとに違うため、uploadImage / onSend は
// 呼び出し側が渡す。
import { useRef, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import {
  adminText,
  redeemText,
  uiText,
  type AdminTextKey,
  type RedeemTextKey,
  type UiTextKey,
} from '@/lib/ui-text';
import type { ChatTextDict } from './ChatMessages';

function dictText(
  dict: ChatTextDict,
  locale: Locale,
  key:
    | 'chatTakePhoto'
    | 'chatChoosePhoto'
    | 'chatRemovePhoto'
    | 'chatPhotoFailed',
): string {
  if (dict === 'redeem') return redeemText(locale, key as RedeemTextKey);
  if (dict === 'admin') return adminText(locale, key as AdminTextKey);
  return uiText(locale, key as UiTextKey);
}

export function ChatComposer({
  locale,
  dict,
  tone,
  placeholder,
  sendLabel,
  disabled = false,
  onSend,
  uploadImage,
}: {
  locale: Locale;
  dict: ChatTextDict;
  tone: 'light' | 'dark';
  placeholder: string;
  sendLabel: string;
  disabled?: boolean;
  /** 送信。成功したら true（入力を消す）。 */
  onSend: (text: string, imageUrl: string | null) => Promise<boolean>;
  /** 画像アップロード。成功したら表示用 URL。 */
  uploadImage: (file: File) => Promise<string>;
}) {
  const [draft, setDraft] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [attachment, setAttachment] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const dark = tone === 'dark';

  const handleFile = async (file: File | null | undefined) => {
    if (!file || uploading) return;
    setUploading(true);
    setPhotoError(false);
    try {
      const url = await uploadImage(file);
      setAttachment(url);
      setPanelOpen(false);
    } catch {
      setPhotoError(true);
    } finally {
      setUploading(false);
    }
  };

  const canSend =
    !disabled && !sending && !uploading && (draft.trim() !== '' || attachment);

  const handleSend = async () => {
    if (!canSend) return;
    setSending(true);
    try {
      const ok = await onSend(draft.trim(), attachment);
      if (ok) {
        setDraft('');
        setAttachment(null);
        setPanelOpen(false);
      }
    } finally {
      setSending(false);
    }
  };

  const attachButtonStyle: React.CSSProperties = {
    flex: 1,
    padding: '12px 8px',
    fontSize: 13.5,
    fontWeight: 700,
    borderRadius: 14,
    border: `1px solid ${dark ? '#333333' : '#cbd5e1'}`,
    backgroundColor: dark ? '#171717' : '#ffffff',
    color: dark ? '#f5f5f5' : '#0f172a',
    cursor: 'pointer',
    boxShadow: dark
      ? '0 3px 10px rgba(0, 0, 0, 0.40)'
      : '0 3px 10px rgba(15, 23, 42, 0.10)',
  };

  return (
    <div>
      {attachment && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            marginBottom: 8,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={attachment}
            alt=""
            style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 10 }}
          />
          <button
            type="button"
            onClick={() => setAttachment(null)}
            style={{
              padding: '6px 12px',
              fontSize: 12.5,
              fontWeight: 700,
              borderRadius: 999,
              border: `1px solid ${dark ? '#404040' : '#cbd5e1'}`,
              backgroundColor: 'transparent',
              color: dark ? '#e5e5e5' : '#334155',
              cursor: 'pointer',
              boxShadow: dark
                ? '0 2px 6px rgba(0, 0, 0, 0.35)'
                : '0 2px 6px rgba(15, 23, 42, 0.08)',
            }}
          >
            {dictText(dict, locale, 'chatRemovePhoto')}
          </button>
        </div>
      )}

      {panelOpen && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <button
            type="button"
            style={attachButtonStyle}
            disabled={uploading}
            onClick={() => cameraRef.current?.click()}
          >
            📷 {dictText(dict, locale, 'chatTakePhoto')}
          </button>
          <button
            type="button"
            style={attachButtonStyle}
            disabled={uploading}
            onClick={() => galleryRef.current?.click()}
          >
            🖼️ {dictText(dict, locale, 'chatChoosePhoto')}
          </button>
        </div>
      )}
      <input
        ref={cameraRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          aria-label="+"
          disabled={disabled || uploading}
          onClick={() => setPanelOpen((prev) => !prev)}
          style={{
            flexShrink: 0,
            width: 42,
            height: 42,
            borderRadius: '50%',
            border: `1px solid ${dark ? '#404040' : '#cbd5e1'}`,
            backgroundColor: dark ? '#171717' : '#ffffff',
            color: dark ? '#f5f5f5' : '#334155',
            fontSize: 22,
            lineHeight: 1,
            cursor: 'pointer',
            boxShadow: dark
              ? '0 3px 10px rgba(0, 0, 0, 0.40)'
              : '0 3px 10px rgba(15, 23, 42, 0.10)',
          }}
        >
          +
        </button>
        <input
          type="text"
          value={draft}
          maxLength={1000}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSend();
          }}
          placeholder={placeholder}
          style={{
            flex: 1,
            padding: '10px 12px',
            fontSize: 14.5,
            borderRadius: 999,
            border: `1px solid ${dark ? '#404040' : '#cbd5e1'}`,
            backgroundColor: dark ? '#171717' : '#ffffff',
            color: dark ? '#f5f5f5' : '#0f172a',
            boxSizing: 'border-box',
            boxShadow: dark
              ? '0 3px 10px rgba(0, 0, 0, 0.35)'
              : '0 3px 10px rgba(15, 23, 42, 0.08)',
          }}
        />
        <button
          type="button"
          disabled={!canSend}
          onClick={() => void handleSend()}
          style={{
            flexShrink: 0,
            padding: '10px 18px',
            fontSize: 14.5,
            fontWeight: 800,
            borderRadius: 999,
            border: 'none',
            backgroundColor: '#19b8a6',
            color: '#ffffff',
            cursor: 'pointer',
            opacity: canSend ? 1 : 0.5,
            boxShadow: '0 4px 12px rgba(25, 184, 166, 0.45)',
          }}
        >
          {sendLabel}
        </button>
      </div>
      {photoError && (
        <p style={{ fontSize: 12.5, color: '#f87171', margin: '6px 0 0' }}>
          {dictText(dict, locale, 'chatPhotoFailed')}
        </p>
      )}
    </div>
  );
}
