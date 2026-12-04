'use client';

// app/event-admin/[eventId]/site/SeoSection.tsx
// 特設サイト編集ページ内の「SEO設定」セクション。
// 検索エンジンの結果や SNS のシェアに出るタイトル・説明文
// （ディスクリプション）・キーワードを編集する。未設定の項目は
// プロジェクト名などから自動で作られた文面が使われ、その文面を
// 初期値として表示する（「自動」バッジ付き）。書き換えて保存すると
// その内容で固定され、「自動に戻す」で未設定に戻せる。
// 保存先は /api/events/{eventId}/site-seo（項目ごとに保存できる）。
// ポータルのみ契約の主催者も、特設サイト編集ページから届く。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  MAX_SEO_DESCRIPTION_LENGTH,
  MAX_SEO_KEYWORDS_LENGTH,
  MAX_SEO_TITLE_LENGTH,
} from '@/lib/event-site-seo';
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
  padding: '22px 22px 26px',
  marginTop: 28,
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
  lineHeight: 1.6,
};

const badgeStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  borderRadius: 999,
  padding: '3px 10px',
  backgroundColor: '#fef3c7',
  color: '#92400e',
  marginLeft: 10,
};

const editedBadgeStyle: React.CSSProperties = {
  ...badgeStyle,
  backgroundColor: '#dcfce7',
  color: '#166534',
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

const textareaStyle: React.CSSProperties = {
  ...inputStyle,
  lineHeight: 1.7,
  resize: 'vertical',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 600,
  marginTop: 16,
};

const primaryButtonStyle: React.CSSProperties = {
  padding: '10px 20px',
  fontWeight: 700,
  fontSize: 14,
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

const errorTextStyle: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: '#b91c1c',
  marginTop: 10,
};

type SeoField = 'title' | 'description' | 'keywords';

interface SiteSeoResponse {
  title: string | null;
  description: string | null;
  keywords: string | null;
  defaults: {
    title: string;
    description: string;
    keywords: string;
  };
}

const FIELD_MAX_LENGTH: Record<SeoField, number> = {
  title: MAX_SEO_TITLE_LENGTH,
  description: MAX_SEO_DESCRIPTION_LENGTH,
  keywords: MAX_SEO_KEYWORDS_LENGTH,
};

export function SeoSection({
  eventId,
  locale,
  callApi,
}: {
  eventId: string;
  locale: Locale;
  callApi: CallApi;
}) {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [stored, setStored] = useState<Record<SeoField, string | null>>({
    title: null,
    description: null,
    keywords: null,
  });
  const [defaults, setDefaults] = useState<SiteSeoResponse['defaults'] | null>(
    null,
  );
  const [drafts, setDrafts] = useState<Record<SeoField, string>>({
    title: '',
    description: '',
    keywords: '',
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const applyResponse = useCallback((data: SiteSeoResponse) => {
    const nextStored: Record<SeoField, string | null> = {
      title: data.title ?? null,
      description: data.description ?? null,
      keywords: data.keywords ?? null,
    };
    setStored(nextStored);
    setDefaults(data.defaults);
    setDrafts({
      title: nextStored.title ?? data.defaults.title,
      description: nextStored.description ?? data.defaults.description,
      keywords: nextStored.keywords ?? data.defaults.keywords,
    });
  }, []);

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/site-seo`,
      )) as SiteSeoResponse;
      applyResponse(data);
      setLoaded(true);
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : '読み込みに失敗しました');
    }
  }, [callApi, eventId, applyResponse]);

  useEffect(() => {
    void load();
  }, [load]);

  const put = useCallback(
    async (payload: Partial<Record<SeoField, string | null>>) => {
      setBusy(true);
      setError('');
      setFeedback('');
      try {
        const data = (await callApi(`/api/events/${eventId}/site-seo`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })) as SiteSeoResponse;
        applyResponse(data);
        setFeedback(adminText(locale, 'savedMessage'));
      } catch (e) {
        setError(e instanceof Error ? e.message : '保存に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [callApi, eventId, applyResponse, locale],
  );

  // 表示中の文面（保存値か自動文面）から変わった項目だけを送る。
  // 未設定の項目をそのまま保存しても、自動文面で固定はしない。
  const save = () => {
    if (!defaults) return;
    const payload: Partial<Record<SeoField, string>> = {};
    (Object.keys(FIELD_MAX_LENGTH) as SeoField[]).forEach((field) => {
      const effective = stored[field] ?? defaults[field];
      if (drafts[field] !== effective) payload[field] = drafts[field];
    });
    if (Object.keys(payload).length === 0) {
      setFeedback(adminText(locale, 'savedMessage'));
      return;
    }
    void put(payload);
  };

  const fieldLabel = (field: SeoField, label: string) => (
    <span>
      {label}
      {stored[field] === null ? (
        <span style={badgeStyle}>{adminText(locale, 'siteSeoAutoBadge')}</span>
      ) : (
        <span style={editedBadgeStyle}>
          {adminText(locale, 'siteLegalEditedBadge')}
        </span>
      )}
    </span>
  );

  const fieldMeta = (field: SeoField) => (
    <>
      <p style={noteTextStyle}>
        {adminText(locale, 'siteCharCount', {
          count: String(drafts[field].length),
          max: String(FIELD_MAX_LENGTH[field]),
        })}
        {field === 'keywords' && (
          <>　{adminText(locale, 'siteSeoKeywordsNote')}</>
        )}
      </p>
      {stored[field] === null && (
        <p style={noteTextStyle}>{adminText(locale, 'siteSeoAutoNote')}</p>
      )}
      {stored[field] !== null && (
        <div style={{ marginTop: 8 }}>
          <button
            type="button"
            style={smallButtonStyle}
            disabled={busy}
            onClick={() => void put({ [field]: null })}
          >
            {adminText(locale, 'siteSeoResetAuto')}
          </button>
        </div>
      )}
    </>
  );

  const updateDraft = (field: SeoField, value: string) =>
    setDrafts((prev) => ({ ...prev, [field]: value }));

  return (
    <section style={cardStyle}>
      <h2 style={sectionTitleStyle}>{adminText(locale, 'siteSeoTitle')}</h2>
      <p style={noteTextStyle}>{adminText(locale, 'siteSeoIntro')}</p>
      {loadError && <p style={errorTextStyle}>{loadError}</p>}
      {!loaded && !loadError && <p style={noteTextStyle}>読み込み中…</p>}
      {loaded && defaults && (
        <div>
          <label style={{ ...labelStyle, marginTop: 10 }}>
            {fieldLabel('title', adminText(locale, 'siteSeoTitleLabel'))}
            <input
              style={inputStyle}
              type="text"
              value={drafts.title}
              maxLength={MAX_SEO_TITLE_LENGTH}
              onChange={(e) => updateDraft('title', e.target.value)}
            />
          </label>
          {fieldMeta('title')}

          <label style={labelStyle}>
            {fieldLabel(
              'description',
              adminText(locale, 'siteSeoDescriptionLabel'),
            )}
            <textarea
              style={textareaStyle}
              rows={3}
              value={drafts.description}
              maxLength={MAX_SEO_DESCRIPTION_LENGTH}
              onChange={(e) => updateDraft('description', e.target.value)}
            />
          </label>
          {fieldMeta('description')}

          <label style={labelStyle}>
            {fieldLabel('keywords', adminText(locale, 'siteSeoKeywordsLabel'))}
            <input
              style={inputStyle}
              type="text"
              value={drafts.keywords}
              maxLength={MAX_SEO_KEYWORDS_LENGTH}
              onChange={(e) => updateDraft('keywords', e.target.value)}
            />
          </label>
          {fieldMeta('keywords')}

          <div style={{ marginTop: 18 }}>
            <button
              type="button"
              style={primaryButtonStyle}
              disabled={busy}
              onClick={save}
            >
              {adminText(locale, 'saveButton')}
            </button>
          </div>
          {error && <p style={errorTextStyle}>{error}</p>}
          {feedback && <p style={adminFeedbackStyle}>{feedback}</p>}
        </div>
      )}
    </section>
  );
}
