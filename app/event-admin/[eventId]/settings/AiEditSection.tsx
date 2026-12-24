'use client';

// app/event-admin/[eventId]/settings/AiEditSection.tsx
// AI設定画面内の「AI編集連携」セクション（プロジェクト設定から分離）。
// 主催者が「AI連携URLを発行する」で連携URL（本文は最初に開いてから
// 30分表示、発行から24時間以内に開く）を発行し、コピーして自分の AI に
// 渡すための画面部品。あわせてキーの失効と、AI が行った編集の履歴も見る。
// 連携URLを開くと、接続メッセージ（ガイドURL・ベースURL・キー・
// 最初の一手）が返り、このURL自体が API ベースURLになる
// （/ai-connect/{token}）。画面に出すのは連携URLだけ
// （2026-12-24 石井さん指定。接続メッセージの表示・コピーは画面に
// 置かない）。発行直後だけ表示し、コピーしたら表示は消す。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import { buildAiConnectUrl } from '@/lib/event-ai-edit-guide';
import { resolveAppOrigin } from '@/lib/app-origin';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ADMIN_VIOLET,
  adminFeedbackStyle,
} from '@/components/AdminBrand';

interface AiEditKeyItem {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

interface AiEditLogItem {
  id: string;
  keyId: string;
  keyLabel: string;
  action: string;
  target: string;
  summary: string;
  at: string | null;
}

type CallApi = (path: string, init?: RequestInit) => Promise<any>;

const VIOLET = ADMIN_VIOLET;

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 12,
  fontSize: 14,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 12,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '12px 22px',
  fontWeight: 700,
  fontSize: 15,
  backgroundColor: VIOLET,
  color: '#ffffff',
  border: 'none',
  borderRadius: 12,
  cursor: 'pointer',
  boxShadow: '0 4px 12px rgba(139, 94, 52, 0.25)',
};

const smallButtonStyle: React.CSSProperties = {
  padding: '7px 14px',
  fontSize: 12.5,
  fontWeight: 700,
  borderRadius: 10,
  border: '1px solid #cbd5e1',
  backgroundColor: '#ffffff',
  cursor: 'pointer',
};

const dangerButtonStyle: React.CSSProperties = {
  ...smallButtonStyle,
  border: '1px solid #fca5a5',
  color: '#b91c1c',
};

const badgeStyle = (active: boolean): React.CSSProperties => ({
  fontSize: 11,
  fontWeight: 700,
  padding: '3px 9px',
  borderRadius: 999,
  backgroundColor: active ? '#dcfce7' : '#e2e8f0',
  color: active ? '#166534' : '#475569',
});

function formatDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ja-JP');
}

export function AiEditSection({
  eventId,
  locale,
  callApi,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
}) {
  const [keys, setKeys] = useState<AiEditKeyItem[]>([]);
  const [logs, setLogs] = useState<AiEditLogItem[]>([]);
  const [label, setLabel] = useState('');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const guideUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/ai-edit-guide`
      : '/ai-edit-guide';

  const loadAll = useCallback(async () => {
    try {
      const [keysData, logsData] = await Promise.all([
        callApi(`/api/events/${eventId}/ai-edit-keys`).catch(() => ({
          keys: [],
        })),
        callApi(`/api/events/${eventId}/ai-edit-logs`).catch(() => ({
          logs: [],
        })),
      ]);
      setKeys((keysData.keys as AiEditKeyItem[]) ?? []);
      setLogs((logsData.logs as AiEditLogItem[]) ?? []);
    } catch {
      // 一覧の取得失敗はセクションを空のままにする（設定ページ本体は止めない）
    }
  }, [callApi, eventId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleIssue = async () => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = await callApi(`/api/events/${eventId}/ai-edit-keys`, {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
      if (typeof data.connectToken !== 'string' || !data.connectToken) {
        // 連携URLが返らなかったら、発行できたように見せない。
        setError(adminText(locale, 'aiEditActionFailed'));
        return;
      }
      setIssuedToken(data.connectToken);
      setCopied(false);
      setLabel('');
      void loadAll();
    } catch {
      setError(adminText(locale, 'aiEditActionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (key: AiEditKeyItem) => {
    if (!window.confirm(adminText(locale, 'aiEditConfirmRevoke'))) return;
    setBusy(true);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/ai-edit-keys/${key.id}`, {
        method: 'DELETE',
      });
      void loadAll();
    } catch {
      setError(adminText(locale, 'aiEditActionFailed'));
    } finally {
      setBusy(false);
    }
  };

  // 主催者がコピーして自分の AI に渡すだけの「連携URL」1つ。
  // トークンが入り、このURL自体が API ベースURLになる（続きにパスを
  // 付けて叩く形。本文は最初に開いてから30分表示）。
  // 発行URLは window.location.origin ではなく公開 origin で組み立てる
  // （内部ホスト漏れ防止。町おこし #101）。
  // トークンがある発行直後だけ組み立てて表示する
  // （発行前にプレースホルダ入りのURLをコピーさせない）。
  const connectionUrl =
    issuedToken && typeof window !== 'undefined'
      ? buildAiConnectUrl(resolveAppOrigin(), issuedToken)
      : null;

  const handleCopyUrl = async () => {
    if (!connectionUrl) return;
    try {
      await navigator.clipboard.writeText(connectionUrl);
      // コピーしたらURLの表示は消す（注意書きどおり。再表示はしない）。
      setIssuedToken(null);
      setCopied(true);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  return (
    <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
      <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 0 }}>
        {adminText(locale, 'aiEditNote')}
      </p>

      <div style={{ marginBottom: 16 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
          {adminText(locale, 'aiEditGuideLabel')}
        </span>
        <a
          href={guideUrl}
          target="_blank"
          rel="noreferrer"
          style={{ fontSize: 13.5, fontWeight: 600, color: VIOLET, wordBreak: 'break-all' }}
        >
          {guideUrl}
        </a>
      </div>

      <label style={labelStyle}>
        {adminText(locale, 'aiEditLabelLabel')}
        <input
          style={inputStyle}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={adminText(locale, 'aiEditLabelPlaceholder')}
        />
      </label>
      <button
        onClick={() => void handleIssue()}
        disabled={busy}
        style={primaryButtonStyle}
      >
        {adminText(locale, 'aiEditIssueButton')}
      </button>
      {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}
      {copied && (
        <p style={adminFeedbackStyle}>
          {adminText(locale, 'aiEditCopied')}
        </p>
      )}
      {error && (
        <p style={{ ...adminFeedbackStyle, color: '#b91c1c' }}>{error}</p>
      )}

      {connectionUrl && (
        <div
          style={{
            marginTop: 16,
            padding: 16,
            borderRadius: 12,
            backgroundColor: '#fffbeb',
            border: '1px solid #fde68a',
          }}
        >
          <div>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>
              {adminText(locale, 'aiEditConnectUrlLabel')}
            </span>
            <p
              style={{
                fontSize: 13,
                lineHeight: 1.6,
                wordBreak: 'break-all',
                backgroundColor: '#ffffff',
                border: `1px solid ${ADMIN_CARD_BORDER}`,
                borderRadius: 8,
                padding: '10px 12px',
                marginTop: 6,
                marginBottom: 0,
              }}
            >
              {connectionUrl}
            </p>
            <button
              onClick={() => void handleCopyUrl()}
              style={{
                ...primaryButtonStyle,
                marginTop: 10,
                width: '100%',
                padding: '16px 22px',
                fontSize: 16,
              }}
            >
              {adminText(locale, 'aiEditCopyUrlButton')}
            </button>
            <p style={{ fontSize: 12.5, color: '#92400e', marginTop: 10 }}>
              {adminText(locale, 'aiEditConnectUrlNote')}
            </p>
          </div>
        </div>
      )}

      <div style={{ marginTop: 24 }}>
        {keys.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b' }}>
            {adminText(locale, 'aiEditKeysEmpty')}
          </p>
        ) : (
          keys.map((key) => (
            <div
              key={key.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                padding: '10px 0',
                borderTop: '1px solid #e2e8f0',
              }}
            >
              <div style={{ fontSize: 13 }}>
                <span style={{ fontWeight: 700 }}>{key.label || 'AI'}</span>{' '}
                <span style={badgeStyle(!key.revoked)}>
                  {key.revoked
                    ? adminText(locale, 'aiEditRevokedBadge')
                    : adminText(locale, 'aiEditActiveBadge')}
                </span>
                <div style={{ color: '#64748b', marginTop: 3 }}>
                  {formatDateTime(key.createdAt)}
                  {' ／ '}
                  {adminText(locale, 'aiEditLastUsedLabel')}：
                  {key.lastUsedAt
                    ? formatDateTime(key.lastUsedAt)
                    : adminText(locale, 'aiEditNeverUsed')}
                </div>
              </div>
              {!key.revoked && (
                <button
                  onClick={() => void handleRevoke(key)}
                  disabled={busy}
                  style={dangerButtonStyle}
                >
                  {adminText(locale, 'aiEditRevokeButton')}
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <h3 style={{ fontSize: 14, fontWeight: 800, marginTop: 28, marginBottom: 6 }}>
        {adminText(locale, 'aiEditLogsTitle')}
      </h3>
      {logs.length === 0 ? (
        <p style={{ fontSize: 13, color: '#64748b' }}>
          {adminText(locale, 'aiEditLogsEmpty')}
        </p>
      ) : (
        logs.map((log) => (
          <div
            key={log.id}
            style={{
              padding: '8px 0',
              borderTop: '1px solid #e2e8f0',
              fontSize: 13,
            }}
          >
            <div style={{ color: '#64748b', fontSize: 12 }}>
              {formatDateTime(log.at)}
              {log.keyLabel ? ` ／ ${log.keyLabel}` : ''}
            </div>
            <div>{log.summary}</div>
          </div>
        ))
      )}
    </div>
  );
}
