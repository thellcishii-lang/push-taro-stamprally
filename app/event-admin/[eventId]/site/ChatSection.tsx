'use client';

// app/event-admin/[eventId]/site/ChatSection.tsx
// 特設サイト設定の「チャット」エリア。マスター＋画面表示＋相手ごとの
// 機能オンオフをここで保存する（保存先はプロジェクトドキュメントの chat、
// API は /api/events/[eventId]/chat/settings）。
//
// 画面表示と機能の連動: 「画面を出す」をオンにするとき、対応する
// 機能がオフなら確認（チャットがオンになりますが良いですか）を出し、
// OK で機能も一緒にオンにする。
//
// 参加店チャットの有料化は課金オプション契約が前提。未契約で
// 「有料」を選ぶと共通ポップアップを出し、[契約する] は集金
// オプションの申込み（参加店課金ページ）へ進む。
import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  adminErrorTextStyle,
  adminFeedbackStyle,
} from '@/components/AdminBrand';
import { siteCardStyle } from './site-admin-common';
import type { SiteChatSettings, ShopChatMode } from '@/lib/event-site';

type CallApi = (
  path: string,
  init?: RequestInit,
) => Promise<Record<string, unknown>>;

const toggleRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  padding: '10px 0',
  borderBottom: '1px solid #f1f5f9',
};

const toggleLabelStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 700,
};

const modalBackdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15,23,42,0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 60,
  padding: 16,
};

const modalCardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: 16,
  padding: '20px 22px',
  maxWidth: 420,
  width: '100%',
  boxShadow: '0 12px 32px rgba(15,23,42,0.25)',
};

const modalPrimaryButtonStyle: React.CSSProperties = {
  padding: '10px 20px',
  fontSize: 14,
  fontWeight: 800,
  borderRadius: 10,
  border: 'none',
  backgroundColor: '#ff4500',
  color: '#ffffff',
  cursor: 'pointer',
};

const modalGhostButtonStyle: React.CSSProperties = {
  padding: '10px 18px',
  fontSize: 14,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <div style={toggleRowStyle}>
      <span style={toggleLabelStyle}>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        style={{
          width: 52,
          height: 30,
          borderRadius: 999,
          border: 'none',
          backgroundColor: checked ? '#19b8a6' : '#cbd5e1',
          position: 'relative',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 3,
            left: checked ? 25 : 3,
            width: 24,
            height: 24,
            borderRadius: '50%',
            backgroundColor: '#ffffff',
            transition: 'left 0.15s',
          }}
        />
      </button>
    </div>
  );
}

export function ChatSection({
  eventId,
  locale,
  callApi,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
}) {
  const [chat, setChat] = useState<SiteChatSettings | null>(null);
  const [billingOptionEnabled, setBillingOptionEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedMessage, setSavedMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  // 画面表示をオンにしたときの連動確認（対象: 'site' | 'app'）
  const [linkConfirm, setLinkConfirm] = useState<'site' | 'app' | null>(null);
  const [billingPopup, setBillingPopup] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await callApi(`/api/events/${eventId}/chat/settings`);
        if (cancelled) return;
        setChat(data.chat as SiteChatSettings);
        setBillingOptionEnabled(data.billingOptionEnabled === true);
      } catch {
        if (!cancelled) {
          setErrorMessage(adminText(locale, 'chatLoadFailed'));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [eventId, callApi, locale]);

  if (!chat) {
    return (
      <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
        <p style={{ fontSize: 13.5, color: '#64748b', margin: 0 }}>
          {adminText(locale, 'chatLoading')}
        </p>
        {errorMessage && (
          <p style={adminErrorTextStyle}>{errorMessage}</p>
        )}
      </section>
    );
  }

  const patch = (next: Partial<SiteChatSettings>) =>
    setChat((prev) => (prev ? { ...prev, ...next } : prev));

  // サイト側の機能が1つでもオンか（サイトの問い合わせ／全体オープン／
  // 参加店チャット／参加店オープン／参加店↔主催者のいずれか）
  const anyFunctionOn =
    chat.inquiryEnabled ||
    chat.openEnabled ||
    chat.shopMode !== 'off' ||
    chat.shopOpenEnabled ||
    chat.organizerShopEnabled;

  const handleDisplaySite = (next: boolean) => {
    if (next && !(chat.enabled && anyFunctionOn)) {
      setLinkConfirm('site');
      return;
    }
    patch({ displaySite: next });
  };

  const handleDisplayApp = (next: boolean) => {
    if (next && !(chat.enabled && anyFunctionOn)) {
      setLinkConfirm('app');
      return;
    }
    patch({ displayApp: next });
  };

  const applyLinkConfirm = () => {
    if (linkConfirm === 'site') {
      patch({
        displaySite: true,
        enabled: true,
        inquiryEnabled: chat.inquiryEnabled || !anyFunctionOn,
      });
    } else if (linkConfirm === 'app') {
      patch({
        displayApp: true,
        enabled: true,
        inquiryEnabled: chat.inquiryEnabled || !anyFunctionOn,
      });
    }
    setLinkConfirm(null);
  };

  const handleShopMode = (mode: ShopChatMode) => {
    if (mode === 'paid' && !billingOptionEnabled) {
      setBillingPopup(true);
      return;
    }
    patch({ shopMode: mode });
  };

  const handleSave = async () => {
    setBusy(true);
    setSavedMessage('');
    setErrorMessage('');
    try {
      const data = await callApi(`/api/events/${eventId}/chat/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat }),
      });
      if (data.error) {
        if (data.code === 'billing_option_required') {
          setBillingPopup(true);
        } else {
          setErrorMessage(String(data.error));
        }
        return;
      }
      setChat(data.chat as SiteChatSettings);
      setSavedMessage(adminText(locale, 'chatSettingsSaved'));
    } catch {
      setErrorMessage(adminText(locale, 'saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const modeButtonStyle = (selected: boolean): React.CSSProperties => ({
    padding: '8px 14px',
    fontSize: 13.5,
    fontWeight: 700,
    borderRadius: 10,
    border: selected ? '2px solid #19b8a6' : '1px solid #cbd5e1',
    backgroundColor: selected ? '#ecfdf5' : '#ffffff',
    cursor: 'pointer',
  });

  return (
    <section style={{ ...siteCardStyle, padding: '16px 20px', marginTop: 8 }}>
      <Toggle
        label={adminText(locale, 'chatMasterLabel')}
        checked={chat.enabled}
        onChange={(next) => patch({ enabled: next })}
      />
      <Toggle
        label={adminText(locale, 'chatDisplaySiteLabel')}
        checked={chat.displaySite}
        onChange={handleDisplaySite}
      />
      <Toggle
        label={adminText(locale, 'chatDisplayAppLabel')}
        checked={chat.displayApp}
        onChange={handleDisplayApp}
      />
      <Toggle
        label={adminText(locale, 'chatInquiryLabel')}
        checked={chat.inquiryEnabled}
        onChange={(next) => patch({ inquiryEnabled: next })}
      />
      <Toggle
        label={adminText(locale, 'chatOpenLabel')}
        checked={chat.openEnabled}
        onChange={(next) => patch({ openEnabled: next })}
      />

      <div style={{ padding: '12px 0', borderBottom: '1px solid #f1f5f9' }}>
        <span style={toggleLabelStyle}>
          {adminText(locale, 'chatShopModeLabel')}
        </span>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            style={modeButtonStyle(chat.shopMode === 'off')}
            onClick={() => handleShopMode('off')}
          >
            {adminText(locale, 'chatShopModeOff')}
          </button>
          <button
            type="button"
            style={modeButtonStyle(chat.shopMode === 'free')}
            onClick={() => handleShopMode('free')}
          >
            {adminText(locale, 'chatShopModeFree')}
          </button>
          <button
            type="button"
            style={modeButtonStyle(chat.shopMode === 'paid')}
            onClick={() => handleShopMode('paid')}
          >
            {adminText(locale, 'chatShopModePaid')}
          </button>
        </div>
        {chat.shopMode === 'paid' && (
          <label
            style={{
              display: 'block',
              fontSize: 13,
              fontWeight: 700,
              marginTop: 10,
            }}
          >
            {adminText(locale, 'chatShopPriceLabel')}
            <input
              type="number"
              min={1}
              value={chat.shopChatPrice ?? ''}
              onChange={(e) =>
                patch({
                  shopChatPrice:
                    e.target.value === '' ? null : Number(e.target.value),
                })
              }
              style={{
                display: 'block',
                width: 180,
                marginTop: 6,
                padding: '8px 10px',
                fontSize: 14,
                borderRadius: 10,
                border: '1px solid #cbd5e1',
              }}
            />
          </label>
        )}
      </div>

      <Toggle
        label={adminText(locale, 'chatShopOpenLabel')}
        checked={chat.shopOpenEnabled}
        onChange={(next) => patch({ shopOpenEnabled: next })}
      />
      <Toggle
        label={adminText(locale, 'chatOrganizerShopLabel')}
        checked={chat.organizerShopEnabled}
        onChange={(next) => patch({ organizerShopEnabled: next })}
      />
      <Toggle
        label={adminText(locale, 'chatAiAutoReplyLabel')}
        checked={chat.aiAutoReply}
        onChange={(next) => patch({ aiAutoReply: next })}
      />

      <div style={{ padding: '12px 0', borderBottom: '1px solid #f1f5f9' }}>
        <label
          style={{ display: 'block', fontSize: 14, fontWeight: 700 }}
        >
          {adminText(locale, 'chatOrganizerCommentLabel')}
          <input
            type="text"
            value={chat.organizerComment}
            maxLength={60}
            onChange={(e) => patch({ organizerComment: e.target.value })}
            style={{
              display: 'block',
              width: '100%',
              marginTop: 6,
              padding: '9px 10px',
              fontSize: 14,
              borderRadius: 10,
              border: '1px solid #cbd5e1',
              boxSizing: 'border-box',
            }}
          />
        </label>
        <p style={{ fontSize: 12.5, color: '#64748b', margin: '6px 0 0' }}>
          {adminText(locale, 'chatOrganizerCommentNote')}
        </p>
      </div>

      <div style={{ marginTop: 16 }}>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={busy}
          style={{
            padding: '10px 22px',
            fontSize: 14,
            fontWeight: 800,
            borderRadius: 10,
            border: 'none',
            backgroundColor: '#8B5E34',
            color: '#ffffff',
            cursor: 'pointer',
            opacity: busy ? 0.6 : 1,
          }}
        >
          {adminText(locale, 'saveButton')}
        </button>
        {savedMessage && <p style={adminFeedbackStyle}>{savedMessage}</p>}
        {errorMessage && <p style={adminErrorTextStyle}>{errorMessage}</p>}
      </div>

      {linkConfirm && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <p style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
              {adminText(locale, 'chatLinkConfirm')}
            </p>
            <div
              style={{
                display: 'flex',
                gap: 10,
                marginTop: 18,
                justifyContent: 'flex-end',
              }}
            >
              <button
                type="button"
                style={modalGhostButtonStyle}
                onClick={() => setLinkConfirm(null)}
              >
                {adminText(locale, 'chatBillingPopupClose')}
              </button>
              <button
                type="button"
                style={{ ...modalPrimaryButtonStyle, backgroundColor: '#19b8a6' }}
                onClick={applyLinkConfirm}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {billingPopup && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <p style={{ fontSize: 15.5, fontWeight: 800, margin: 0 }}>
              {adminText(locale, 'chatBillingPopupTitle')}
            </p>
            <p style={{ fontSize: 14, lineHeight: 1.7, marginTop: 10 }}>
              {adminText(locale, 'chatBillingPopupBody')}
            </p>
            <div
              style={{
                display: 'flex',
                gap: 10,
                marginTop: 18,
                justifyContent: 'flex-end',
              }}
            >
              <button
                type="button"
                style={modalGhostButtonStyle}
                onClick={() => setBillingPopup(false)}
              >
                {adminText(locale, 'chatBillingPopupClose')}
              </button>
              <button
                type="button"
                style={modalPrimaryButtonStyle}
                onClick={() => {
                  window.location.href = `/event-admin/${eventId}/billing`;
                }}
              >
                {adminText(locale, 'chatBillingPopupApply')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
