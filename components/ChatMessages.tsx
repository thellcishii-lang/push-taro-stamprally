'use client';

// components/ChatMessages.tsx
// チャットの会話（トーク）表示の共通部品。LINE と同じ並び:
// - 自分の発言は右、相手の発言は左
// - アイコン＋名前は相手の発言にだけ付ける（自分は吹き出しのみ）
// - 発言は投稿時に全言語へ翻訳済みで、吹き出しには閲覧者の言語の
//   文をそのまま出す（その言語の翻訳が無い発言は原文を出す）。
// - 閲覧者の言語の翻訳が無い発言にだけ「翻訳」タップがあり、
//   押すとオンデマンド翻訳が原文の下に出る。翻訳結果は発言に
//   キャッシュされるため、2回目以降は通信しない。
// 参加者・参加店・主催者の各会話画面がこの部品に揃える。
import { useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { isChatIconImageUrl } from '@/lib/chat-hub';
import {
  adminText,
  redeemText,
  uiText,
  type AdminTextKey,
  type RedeemTextKey,
  type UiTextKey,
} from '@/lib/ui-text';

export type ChatTextDict = 'ui' | 'redeem' | 'admin';

export interface ChatMessageItem {
  id: string;
  mine: boolean;
  /**
   * 相手のアイコン（絵文字1つ、または相手が設定したアイコン画像の
   * URL）。画像 URL のときは丸い画像で描く。自分の発言では使わない。
   */
  icon: string;
  /** 相手の名前。自分の発言では使わない。 */
  senderName: string;
  text: string;
  imageUrl: string | null;
  translations: Partial<Record<Locale, string>>;
}

type TranslateState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'shown'; text: string }
  | { status: 'failed' };

function dictText(
  dict: ChatTextDict,
  locale: Locale,
  key: 'chatTranslate' | 'chatTranslating' | 'chatTranslateFailed',
): string {
  if (dict === 'redeem') return redeemText(locale, key as RedeemTextKey);
  if (dict === 'admin') return adminText(locale, key as AdminTextKey);
  return uiText(locale, key as UiTextKey);
}

export function ChatMessages({
  locale,
  dict,
  tone,
  messages,
  onTranslate,
  onSenderClick,
}: {
  locale: Locale;
  dict: ChatTextDict;
  tone: 'light' | 'dark';
  messages: ChatMessageItem[];
  /** 翻訳APIを叩く。成功したら翻訳文、失敗したら null。 */
  onTranslate: (message: ChatMessageItem) => Promise<string | null>;
  /** 相手のアイコン・名前を押したとき（全体チャットの友達申請用）。 */
  onSenderClick?: (message: ChatMessageItem) => void;
}) {
  const [states, setStates] = useState<Record<string, TranslateState>>({});
  const dark = tone === 'dark';

  const handleTranslate = async (message: ChatMessageItem) => {
    const current = states[message.id];
    if (current?.status === 'busy' || current?.status === 'shown') return;
    // キャッシュ済みなら通信せずそのまま出す
    const cached = message.translations[locale];
    if (cached) {
      setStates((prev) => ({
        ...prev,
        [message.id]: { status: 'shown', text: cached },
      }));
      return;
    }
    setStates((prev) => ({ ...prev, [message.id]: { status: 'busy' } }));
    const translated = await onTranslate(message).catch(() => null);
    setStates((prev) => ({
      ...prev,
      [message.id]: translated
        ? { status: 'shown', text: translated }
        : { status: 'failed' },
    }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {messages.map((message) => {
        const state = states[message.id] ?? { status: 'idle' as const };
        // 投稿時に保存された閲覧者言語の翻訳があればそれを本文にする
        const stored = message.translations[locale];
        const bodyText = stored ?? message.text;
        if (message.mine) {
          return (
            <div
              key={message.id}
              style={{ alignSelf: 'flex-end', maxWidth: '82%' }}
            >
              {message.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={message.imageUrl}
                  alt=""
                  style={{
                    display: 'block',
                    maxWidth: 220,
                    width: '100%',
                    borderRadius: 16,
                    marginBottom: bodyText ? 6 : 0,
                  }}
                />
              )}
              {bodyText && (
                <div
                  style={{
                    backgroundColor: '#19b8a6',
                    color: '#ffffff',
                    borderRadius: 18,
                    padding: '8px 12px',
                    fontSize: 14.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    boxShadow: '0 2px 8px rgba(25, 184, 166, 0.30)',
                  }}
                >
                  {bodyText}
                </div>
              )}
            </div>
          );
        }
        const avatarStyle: React.CSSProperties = {
          flexShrink: 0,
          width: 34,
          height: 34,
          borderRadius: '50%',
          border: 'none',
          padding: 0,
          backgroundColor: dark ? '#262626' : '#e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 17,
          overflow: 'hidden',
          boxShadow: dark
            ? '0 2px 6px rgba(0, 0, 0, 0.40)'
            : '0 2px 6px rgba(15, 23, 42, 0.10)',
          cursor: onSenderClick ? 'pointer' : 'default',
        };
        const avatarContent = isChatIconImageUrl(message.icon) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={message.icon}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
        ) : (
          message.icon
        );
        return (
          <div
            key={message.id}
            style={{
              alignSelf: 'flex-start',
              maxWidth: '85%',
              display: 'flex',
              gap: 8,
            }}
          >
            {onSenderClick ? (
              <button
                type="button"
                aria-label={message.senderName || undefined}
                onClick={() => onSenderClick(message)}
                style={avatarStyle}
              >
                {avatarContent}
              </button>
            ) : (
              <span aria-hidden style={avatarStyle}>
                {avatarContent}
              </span>
            )}
            <div style={{ minWidth: 0 }}>
              {message.senderName &&
                (onSenderClick ? (
                  <button
                    type="button"
                    onClick={() => onSenderClick(message)}
                    style={{
                      display: 'block',
                      padding: 0,
                      border: 'none',
                      background: 'none',
                      fontSize: 11.5,
                      color: dark ? '#a3a3a3' : '#64748b',
                      marginBottom: 2,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    {message.senderName}
                  </button>
                ) : (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: dark ? '#a3a3a3' : '#64748b',
                      marginBottom: 2,
                    }}
                  >
                    {message.senderName}
                  </div>
                ))}
              {message.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={message.imageUrl}
                  alt=""
                  style={{
                    display: 'block',
                    maxWidth: 220,
                    width: '100%',
                    borderRadius: 16,
                    marginBottom: bodyText ? 6 : 0,
                  }}
                />
              )}
              {bodyText && (
                <div
                  style={{
                    backgroundColor: dark ? '#262626' : '#ffffff',
                    color: dark ? '#f5f5f5' : '#0f172a',
                    borderRadius: 18,
                    padding: '8px 12px',
                    fontSize: 14.5,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    boxShadow: dark
                      ? '0 2px 8px rgba(0, 0, 0, 0.35)'
                      : '0 2px 8px rgba(15, 23, 42, 0.10)',
                  }}
                >
                  {bodyText}
                </div>
              )}
              {message.text && !stored && state.status !== 'shown' && (
                <button
                  type="button"
                  disabled={state.status === 'busy'}
                  onClick={() => void handleTranslate(message)}
                  style={{
                    marginTop: 4,
                    padding: 0,
                    border: 'none',
                    background: 'none',
                    fontSize: 12,
                    fontWeight: 700,
                    color: dark ? '#7dd3c8' : '#0f766e',
                    cursor: 'pointer',
                  }}
                >
                  {state.status === 'busy'
                    ? dictText(dict, locale, 'chatTranslating')
                    : dictText(dict, locale, 'chatTranslate')}
                </button>
              )}
              {state.status === 'shown' && (
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 13.5,
                    lineHeight: 1.6,
                    color: dark ? '#d4d4d4' : '#334155',
                    backgroundColor: dark ? '#1a1a1a' : '#f8fafc',
                    borderRadius: 10,
                    padding: '6px 10px',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {state.text}
                </div>
              )}
              {state.status === 'failed' && (
                <p
                  style={{
                    fontSize: 12,
                    color: '#b91c1c',
                    margin: '4px 0 0',
                  }}
                >
                  {dictText(dict, locale, 'chatTranslateFailed')}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
