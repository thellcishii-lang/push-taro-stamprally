'use client';

// components/ChatIconPicker.tsx
// チャットの自分のアイコン画像を選ぶ共通部品。参加者・主催者・
// 参加店の3ロールのチャット画面がこれに揃える。
// 動き: 画像を選ぶ → 端末の中でアイコン用に最適化（縮小・再
// エンコード。lib/image-optimize.ts）→ 呼び出し側の uploadImage で
// アップロード → 返ってきた URL を onSaveIcon で保存する。
// 保存先はロールごとに違う（参加者=プロフィール、主催者=チャット
// 設定、参加店=参加店情報）ため、保存処理は呼び出し側が渡す。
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
import { optimizeIconImage } from '@/lib/image-optimize';
import type { ChatTextDict } from './ChatMessages';

type IconTextKey =
  | 'chatIconLabel'
  | 'chatIconChangeButton'
  | 'chatIconRemoveButton'
  | 'chatIconSaved'
  | 'chatIconFailed';

function dictText(
  dict: ChatTextDict,
  locale: Locale,
  key: IconTextKey,
): string {
  if (dict === 'redeem') return redeemText(locale, key as RedeemTextKey);
  if (dict === 'admin') return adminText(locale, key as AdminTextKey);
  return uiText(locale, key as UiTextKey);
}

export function ChatIconPicker({
  locale,
  dict,
  tone,
  iconUrl,
  fallbackEmoji,
  uploadImage,
  onSaveIcon,
  deferSave,
}: {
  locale: Locale;
  dict: ChatTextDict;
  tone: 'light' | 'dark';
  /** 保存を外側の保存ボタンに委ねる場合 true（保存済み表示を出さない）。 */
  deferSave?: boolean;
  /** 現在のアイコン画像 URL。未設定は null（既定の絵文字を出す）。 */
  iconUrl: string | null;
  /** アイコン未設定のときに丸の中に出す既定の絵文字。 */
  fallbackEmoji: string;
  /** 画像アップロード。成功したら表示用 URL。 */
  uploadImage: (file: File) => Promise<string>;
  /** アイコンの保存。null は「元に戻す」（アイコンなし）。 */
  onSaveIcon: (iconUrl: string | null) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageOk, setMessageOk] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dark = tone === 'dark';

  const apply = async (next: string | null) => {
    setBusy(true);
    setMessage('');
    try {
      await onSaveIcon(next);
      if (!deferSave) {
        setMessageOk(true);
        setMessage(dictText(dict, locale, 'chatIconSaved'));
      }
    } catch {
      setMessageOk(false);
      setMessage(dictText(dict, locale, 'chatIconFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setMessage('');
    try {
      // 大きな画像は端末の中でアイコン用に小さくしてから送る
      const optimized = await optimizeIconImage(file);
      const url = await uploadImage(optimized);
      await onSaveIcon(url);
      if (!deferSave) {
        setMessageOk(true);
        setMessage(dictText(dict, locale, 'chatIconSaved'));
      }
    } catch {
      setMessageOk(false);
      setMessage(dictText(dict, locale, 'chatIconFailed'));
    } finally {
      setBusy(false);
    }
  };

  const buttonStyle: React.CSSProperties = {
    padding: '7px 14px',
    fontSize: 12.5,
    fontWeight: 700,
    borderRadius: 10,
    border: `1px solid ${dark ? '#404040' : '#cbd5e1'}`,
    backgroundColor: dark ? '#262626' : '#ffffff',
    color: dark ? '#f5f5f5' : '#0f172a',
    cursor: 'pointer',
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span
          aria-hidden
          style={{
            flexShrink: 0,
            width: 44,
            height: 44,
            borderRadius: '50%',
            backgroundColor: dark ? '#262626' : '#e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 22,
            overflow: 'hidden',
          }}
        >
          {iconUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={iconUrl}
              alt=""
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                display: 'block',
              }}
            />
          ) : (
            fallbackEmoji
          )}
        </span>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13.5,
            fontWeight: 700,
            color: dark ? '#f5f5f5' : '#0f172a',
          }}
        >
          {dictText(dict, locale, 'chatIconLabel')}
        </span>
        <button
          type="button"
          style={buttonStyle}
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          {dictText(dict, locale, 'chatIconChangeButton')}
        </button>
        {iconUrl && (
          <button
            type="button"
            style={buttonStyle}
            disabled={busy}
            onClick={() => void apply(null)}
          >
            {dictText(dict, locale, 'chatIconRemoveButton')}
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {message && (
        <p
          style={{
            fontSize: 12.5,
            color: messageOk
              ? dark
                ? '#4ade80'
                : '#15803d'
              : dark
                ? '#f87171'
                : '#b91c1c',
            margin: '8px 0 0',
          }}
        >
          {message}
        </p>
      )}
    </div>
  );
}
