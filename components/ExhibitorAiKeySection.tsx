'use client';

// components/ExhibitorAiKeySection.tsx
// 参加店・協賛の「自分専用AIキー」の発行・失効エリア。
// 主催者のAI設定（AiEditSection）と同じ作法: 「AI連携URLを発行する」
// で発行した時だけ、連携URL（本文は最初に開いてから30分表示、発行から
// 24時間以内に開く）（/ai-connect/{token}、開くと接続メッセージが返り、
// このURL自体が API ベースURLになる）を一度だけ表示し、コピーして
// 自分のAIに渡してもらう。画面に出すのは連携URLだけ
// （2026-12-24 石井さん指定）。発行直後だけ表示し、コピーしたら
// その表示は消す。
// キーの権限は自分のレコードだけ（lib/exhibitor-ai-key.ts）。
// 固定文は lib/ui-text.ts の REDEEM_TEXT（本人の言語で出す）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { redeemText } from '@/lib/ui-text';
import { buildAiConnectUrl } from '@/lib/event-ai-edit-guide';
import { resolveAppOrigin } from '@/lib/app-origin';

type CallApi = (path: string, init?: RequestInit) => Promise<unknown>;

interface AiKeyItem {
  id: string;
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revoked: boolean;
}

const ACCENT = 'var(--theme-accent, #8B5E34)';

const inputStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '11px 12px',
  marginTop: 6,
  border: '1px solid #cbd5e1',
  borderRadius: 10,
  fontSize: 15,
  backgroundColor: '#ffffff',
  boxSizing: 'border-box',
};

function formatDateTime(value: string | null, locale: Locale): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ExhibitorAiKeySection({
  eventId,
  locale,
  callApi,
  kind,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
  kind: 'shop' | 'advertiser';
}) {
  const [keys, setKeys] = useState<AiKeyItem[] | null>(null);
  const [label, setLabel] = useState('');
  const [issuedUrl, setIssuedUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(issuedUrl);
      // コピーしたらURLの表示は消す（注意書きどおり。再表示はしない）。
      setIssuedUrl('');
      setCopied(true);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/exhibitor-ai-keys`,
      )) as { keys?: AiKeyItem[] };
      setKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch {
      setKeys(null);
      setError(redeemText(locale, 'aiKeyLoadFailed'));
    }
  }, [callApi, eventId, locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleIssue = async () => {
    setBusy(true);
    setError('');
    setIssuedUrl('');
    setCopied(false);
    try {
      const data = (await callApi(
        `/api/events/${eventId}/exhibitor-ai-keys`,
        {
          method: 'POST',
          body: JSON.stringify({ label: label.trim() || undefined }),
        },
      )) as {
        connectToken?: string;
      };
      if (typeof data.connectToken !== 'string' || !data.connectToken) {
        // 連携URLが返らなかったら、発行できたように見せない。
        setError(redeemText(locale, 'aiKeyIssueFailed'));
        return;
      }
      setIssuedUrl(
        buildAiConnectUrl(resolveAppOrigin(), data.connectToken),
      );
      setLabel('');
      await load();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : redeemText(locale, 'aiKeyIssueFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    setBusy(true);
    setError('');
    try {
      await callApi(`/api/events/${eventId}/exhibitor-ai-keys/${keyId}`, {
        method: 'DELETE',
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginTop: 14 }}>
      <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.7, margin: 0 }}>
        {redeemText(
          locale,
          kind === 'advertiser'
            ? 'aiKeySectionNoteAdvertiser'
            : 'aiKeySectionNoteShop',
        )}
      </p>

      <label
        style={{ display: 'block', fontSize: 13, fontWeight: 600, marginTop: 14 }}
      >
        {redeemText(locale, 'aiKeyLabelLabel')}
        <input
          style={inputStyle}
          value={label}
          maxLength={50}
          placeholder={redeemText(locale, 'aiKeyLabelPlaceholder')}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={() => void handleIssue()}
        disabled={busy}
        style={{
          display: 'block',
          width: '100%',
          marginTop: 12,
          padding: '13px',
          border: 'none',
          borderRadius: 12,
          backgroundColor: ACCENT,
          color: '#ffffff',
          fontWeight: 700,
          fontSize: 15,
          cursor: 'pointer',
          opacity: busy ? 0.6 : 1,
        }}
      >
        {redeemText(locale, 'aiKeyIssueButton')}
      </button>

      {copied && (
        <p style={{ fontSize: 13, fontWeight: 700, color: '#166534', margin: '14px 0 0' }}>
          {redeemText(locale, 'aiKeyCopiedLabel')}
        </p>
      )}

      {issuedUrl && (
        <div style={{ marginTop: 14 }}>
          <p style={{ fontSize: 13, fontWeight: 700, margin: 0 }}>
            {redeemText(locale, 'aiKeyConnectUrlLabel')}
          </p>
          <p
            style={{
              fontSize: 13,
              lineHeight: 1.6,
              wordBreak: 'break-all',
              backgroundColor: '#fffbeb',
              border: '1px solid #cbd5e1',
              borderRadius: 10,
              padding: '10px 12px',
              marginTop: 8,
              marginBottom: 0,
            }}
          >
            {issuedUrl}
          </p>
          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            style={{
              display: 'block',
              width: '100%',
              marginTop: 10,
              padding: '15px',
              border: 'none',
              borderRadius: 12,
              backgroundColor: ACCENT,
              color: '#ffffff',
              fontWeight: 700,
              fontSize: 15.5,
              cursor: 'pointer',
            }}
          >
            {redeemText(locale, 'aiKeyCopyUrlButton')}
          </button>
          <p style={{ fontSize: 12.5, color: '#b45309', margin: '10px 0 0' }}>
            {redeemText(locale, 'aiKeyConnectUrlNote')}
          </p>
        </div>
      )}

      {error && (
        <p style={{ fontSize: 13, color: '#b91c1c', marginTop: 10 }}>{error}</p>
      )}

      <div style={{ marginTop: 16 }}>
        {keys === null ? null : keys.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
            {redeemText(locale, 'aiKeyListEmpty')}
          </p>
        ) : (
          keys.map((key) => (
            <div
              key={key.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '10px 12px',
                marginTop: 8,
                border: '1px solid #e2e8f0',
                borderRadius: 12,
                backgroundColor: '#ffffff',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: 13.5, fontWeight: 700, margin: 0 }}>
                  {key.label || redeemText(locale, 'aiKeySectionTitle')}
                </p>
                <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>
                  {formatDateTime(key.createdAt, locale)}
                </p>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  backgroundColor: key.revoked ? '#e2e8f0' : '#dcfce7',
                  color: key.revoked ? '#475569' : '#166534',
                  flexShrink: 0,
                }}
              >
                {redeemText(
                  locale,
                  key.revoked ? 'aiKeyRevokedLabel' : 'aiKeyActiveLabel',
                )}
              </span>
              {!key.revoked && (
                <button
                  type="button"
                  onClick={() => void handleRevoke(key.id)}
                  disabled={busy}
                  style={{
                    padding: '7px 12px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    borderRadius: 10,
                    border: '1px solid #fca5a5',
                    backgroundColor: '#ffffff',
                    color: '#b91c1c',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  {redeemText(locale, 'aiKeyRevokeButton')}
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
