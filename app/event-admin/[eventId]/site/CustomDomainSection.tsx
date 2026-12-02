'use client';

// app/event-admin/[eventId]/site/CustomDomainSection.tsx
// 特設サイト編集ページ内の「独自ドメイン」セクション。
// 主催者が自分のドメインを申請し、本家から返る DNS レコードの案内を見て
// ドメイン業者で設定し、接続状態を確認するための画面部品。
// 正は本家レジストリで、ここは本家受付 API の中継結果を表示するだけ。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  customDomainDisplayState,
  isReservedCustomDomainHostname,
  isValidCustomDomainHostname,
  normalizeCustomDomainHostname,
  type CustomDomainDisplayState,
  type CustomDomainInfo,
  type CustomDomainStatus,
} from '@/lib/custom-domain';
import {
  ADMIN_CARD_BORDER,
  ADMIN_CARD_SHADOW,
  ADMIN_VIOLET,
  adminFeedbackStyle,
} from '@/components/AdminBrand';

type CallApi = (path: string, init?: RequestInit) => Promise<any>;

const VIOLET = ADMIN_VIOLET;

const cardStyle: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 18,
  boxShadow: ADMIN_CARD_SHADOW,
};

const sectionTitleStyle: React.CSSProperties = {
  fontSize: 18,
  fontWeight: 800,
  margin: 0,
};

const noteTextStyle: React.CSSProperties = {
  fontSize: 12.5,
  color: '#64748b',
  marginTop: 5,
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

const BADGE_COLORS: Record<
  Exclude<CustomDomainDisplayState, 'none'>,
  { bg: string; fg: string }
> = {
  applying: { bg: '#e2e8f0', fg: '#475569' },
  dns: { bg: '#fef3c7', fg: '#92400e' },
  active: { bg: '#dcfce7', fg: '#166534' },
  error: { bg: '#fee2e2', fg: '#b91c1c' },
  disabled: { bg: '#e2e8f0', fg: '#475569' },
};

function badgeStyle(state: CustomDomainDisplayState): React.CSSProperties {
  const colors = BADGE_COLORS[state === 'none' ? 'applying' : state];
  return {
    fontSize: 11,
    fontWeight: 700,
    padding: '3px 9px',
    borderRadius: 999,
    backgroundColor: colors.bg,
    color: colors.fg,
  };
}

function formatDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ja-JP');
}

interface DomainResponse {
  domain: CustomDomainInfo | null;
  customDomain: string | null;
  customDomainStatus: CustomDomainStatus | null;
}

export function CustomDomainSection({
  eventId,
  locale,
  callApi,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
}) {
  const [loaded, setLoaded] = useState(false);
  const [domain, setDomain] = useState<CustomDomainInfo | null>(null);
  const [mirrorHostname, setMirrorHostname] = useState<string | null>(null);
  const [mirrorStatus, setMirrorStatus] =
    useState<CustomDomainStatus | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const applyResponse = useCallback((data: DomainResponse) => {
    setDomain(data.domain ?? null);
    setMirrorHostname(data.customDomain ?? null);
    setMirrorStatus(data.customDomainStatus ?? null);
  }, []);

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/custom-domain`,
      )) as DomainResponse;
      applyResponse(data);
    } catch {
      // 取得失敗時は未申請表示のままにする（特設サイト編集ページ本体は止めない）
    } finally {
      setLoaded(true);
    }
  }, [applyResponse, callApi, eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 表示状態は本家情報が正。無い間はミラー状態から組み立てる。
  const effectiveInfo: Pick<
    CustomDomainInfo,
    'status' | 'dnsRecords' | 'lastError'
  > | null =
    domain ??
    (mirrorHostname
      ? {
          status: mirrorStatus ?? 'pending',
          dnsRecords: [],
          lastError: null,
        }
      : null);
  const state = customDomainDisplayState(effectiveInfo);
  const hostname = domain?.hostname ?? mirrorHostname;

  const statusText = (s: CustomDomainDisplayState): string => {
    switch (s) {
      case 'dns':
        return adminText(locale, 'customDomainStatusDns');
      case 'active':
        return adminText(locale, 'customDomainStatusActive');
      case 'error':
        return adminText(locale, 'customDomainStatusError');
      case 'disabled':
        return adminText(locale, 'customDomainStatusDisabled');
      default:
        return adminText(locale, 'customDomainStatusApplying');
    }
  };

  const handleApply = async () => {
    const normalized = normalizeCustomDomainHostname(input);
    if (!normalized || !isValidCustomDomainHostname(normalized)) {
      setError(adminText(locale, 'customDomainInvalid'));
      return;
    }
    if (isReservedCustomDomainHostname(normalized)) {
      setError(adminText(locale, 'customDomainReserved'));
      return;
    }
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = (await callApi(`/api/events/${eventId}/custom-domain`, {
        method: 'POST',
        body: JSON.stringify({ hostname: normalized }),
      })) as DomainResponse;
      applyResponse(data);
      setInput('');
      setFeedback(adminText(locale, 'customDomainApplied'));
    } catch (e) {
      setError(
        e instanceof Error && e.message
          ? e.message
          : adminText(locale, 'customDomainActionFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!window.confirm(adminText(locale, 'customDomainConfirmRemove'))) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const data = (await callApi(`/api/events/${eventId}/custom-domain`, {
        method: 'DELETE',
      })) as DomainResponse;
      setDomain(null);
      setMirrorHostname(data.customDomain ?? hostname);
      setMirrorStatus('disabled');
      setFeedback(adminText(locale, 'customDomainRemoved'));
    } catch (e) {
      setError(
        e instanceof Error && e.message
          ? e.message
          : adminText(locale, 'customDomainActionFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // コピーできない環境では表示から手動でコピーしてもらう
    }
  };

  const showForm = state === 'none' || state === 'disabled';

  return (
    <section style={{ marginTop: 32 }}>
      <h2 style={sectionTitleStyle}>
        {adminText(locale, 'customDomainTitle')}
      </h2>
      <p style={noteTextStyle}>{adminText(locale, 'customDomainNote')}</p>
      <div style={{ ...cardStyle, marginTop: 12, padding: 24 }}>
        {!loaded ? null : showForm ? (
          <>
            {state === 'disabled' && hostname && (
              <p style={{ fontSize: 13, marginTop: 0 }}>
                {adminText(locale, 'customDomainCurrentLabel')}：{' '}
                <strong>{hostname}</strong>{' '}
                <span style={badgeStyle('disabled')}>
                  {statusText('disabled')}
                </span>
              </p>
            )}
            <label style={labelStyle}>
              {adminText(locale, 'customDomainLabel')}
              <input
                style={inputStyle}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={adminText(locale, 'customDomainPlaceholder')}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <button
              onClick={() => void handleApply()}
              disabled={busy}
              style={primaryButtonStyle}
            >
              {adminText(locale, 'customDomainApplyButton')}
            </button>
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, marginTop: 0 }}>
              {adminText(locale, 'customDomainCurrentLabel')}：
            </p>
            <p
              style={{
                fontSize: 17,
                fontWeight: 800,
                margin: '0 0 8px',
                wordBreak: 'break-all',
              }}
            >
              {hostname}{' '}
              <span style={badgeStyle(state)}>{statusText(state)}</span>
            </p>
            {domain?.lastCheckedAt && (
              <p style={{ fontSize: 12, color: '#64748b', margin: '0 0 8px' }}>
                {adminText(locale, 'customDomainLastCheckedLabel')}：
                {formatDateTime(domain.lastCheckedAt)}
              </p>
            )}
            {domain?.lastError && (
              <p style={{ fontSize: 13, color: '#b91c1c', margin: '0 0 8px' }}>
                {adminText(locale, 'customDomainErrorLabel')}：
                {domain.lastError}
              </p>
            )}

            {domain && domain.dnsRecords.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3 style={{ fontSize: 14, fontWeight: 800, margin: '0 0 6px' }}>
                  {adminText(locale, 'customDomainDnsTitle')}
                </h3>
                <p style={noteTextStyle}>
                  {adminText(locale, 'customDomainDnsNote')}
                </p>
                {domain.dnsRecords.map((record, i) => {
                  const key = `${i}:${record.type}:${record.domainName}:${record.rdata}`;
                  return (
                    <div
                      key={key}
                      style={{
                        padding: '10px 0',
                        borderTop: '1px solid #e2e8f0',
                        fontSize: 13,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: 999,
                          backgroundColor:
                            record.requiredAction === 'REMOVE'
                              ? '#fee2e2'
                              : '#dcfce7',
                          color:
                            record.requiredAction === 'REMOVE'
                              ? '#b91c1c'
                              : '#166534',
                        }}
                      >
                        {record.requiredAction === 'REMOVE'
                          ? adminText(locale, 'customDomainDnsRemove')
                          : adminText(locale, 'customDomainDnsAdd')}
                      </span>{' '}
                      <strong>{record.type}</strong> {record.domainName}
                      <code
                        style={{
                          display: 'block',
                          marginTop: 4,
                          wordBreak: 'break-all',
                          backgroundColor: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: 8,
                          padding: '8px 10px',
                        }}
                      >
                        {record.rdata}
                      </code>
                      <button
                        onClick={() => void handleCopy(key, record.rdata)}
                        style={{ ...smallButtonStyle, marginTop: 8 }}
                      >
                        {copiedKey === key
                          ? adminText(locale, 'customDomainCopied')
                          : adminText(locale, 'customDomainCopyButton')}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div
              style={{
                marginTop: 20,
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <button
                onClick={() => void load()}
                disabled={busy}
                style={smallButtonStyle}
              >
                {adminText(locale, 'customDomainRefreshButton')}
              </button>
              <button
                onClick={() => void handleRemove()}
                disabled={busy}
                style={dangerButtonStyle}
              >
                {adminText(locale, 'customDomainRemoveButton')}
              </button>
            </div>
          </>
        )}
        {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}
        {error && (
          <p style={{ ...adminFeedbackStyle, color: '#b91c1c' }}>{error}</p>
        )}
      </div>
    </section>
  );
}
