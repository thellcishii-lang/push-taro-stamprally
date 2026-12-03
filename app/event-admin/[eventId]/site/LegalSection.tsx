'use client';

// app/event-admin/[eventId]/site/LegalSection.tsx
// 特設サイト編集ページ内の「法務ページ」セクション。
// 利用規約・プライバシーポリシー・よくある質問・特定商取引法に基づく
// 表記を、項目ごとに開いて編集する。サイトを公開する際の約束として
// 必ず入れるもので、各項目の頭に「なぜ付けるか」を書いてある。
// 未設定の項目はデフォルト文が初期値になり、「現在はデフォルトのまま
// です」と案内する。保存先は /api/events/{eventId}/site-legal
// （項目ごとに独立して保存できる。特商法は電話番号が必須）。
import { useCallback, useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { adminText } from '@/lib/ui-text';
import {
  MAX_LEGAL_FAQ_ANSWER_LENGTH,
  MAX_LEGAL_FAQ_ITEMS,
  MAX_LEGAL_FAQ_QUESTION_LENGTH,
  MAX_LEGAL_PRIVACY_LENGTH,
  MAX_LEGAL_TERMS_LENGTH,
  type SiteLegalFaqItem,
  type SiteLegalTokusho,
} from '@/lib/event-site-legal';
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

const itemBoxStyle: React.CSSProperties = {
  border: `1px solid ${ADMIN_CARD_BORDER}`,
  borderRadius: 14,
  padding: '16px 16px 18px',
  marginTop: 16,
};

const itemTitleStyle: React.CSSProperties = {
  fontSize: 15,
  fontWeight: 700,
  margin: 0,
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
  marginTop: 14,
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

const dangerButtonStyle: React.CSSProperties = {
  ...smallButtonStyle,
  border: '1px solid #fca5a5',
  color: '#b91c1c',
};

const defaultNoticeStyle: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: '#92400e',
  backgroundColor: '#fef3c7',
  borderRadius: 10,
  padding: '8px 12px',
  marginTop: 12,
};

const errorTextStyle: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: '#b91c1c',
  marginTop: 10,
};

type ItemKey = 'terms' | 'privacy' | 'faq' | 'tokusho';

interface LegalResponse {
  termsText: string | null;
  privacyText: string | null;
  faqItems: SiteLegalFaqItem[] | null;
  tokusho: SiteLegalTokusho | null;
  defaults: {
    termsText: string;
    privacyText: string;
    faqItems: SiteLegalFaqItem[];
  };
  tokushoPrefill: {
    businessName: string;
    representativeName: string;
    address: string;
    phone: string;
    email: string;
  };
}

interface TokushoDraft {
  businessName: string;
  representativeName: string;
  address: string;
  phone: string;
  email: string;
  additionalNote: string;
}

function tokushoToDraft(tokusho: SiteLegalTokusho): TokushoDraft {
  return {
    businessName: tokusho.businessName,
    representativeName: tokusho.representativeName,
    address: tokusho.address,
    phone: tokusho.phone,
    email: tokusho.email,
    additionalNote: tokusho.additionalNote ?? '',
  };
}

export function LegalSection({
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
  const [open, setOpen] = useState<Record<ItemKey, boolean>>({
    terms: false,
    privacy: false,
    faq: false,
    tokusho: false,
  });
  const [storedTerms, setStoredTerms] = useState<string | null>(null);
  const [storedPrivacy, setStoredPrivacy] = useState<string | null>(null);
  const [storedFaq, setStoredFaq] = useState<SiteLegalFaqItem[] | null>(null);
  const [storedTokusho, setStoredTokusho] = useState<SiteLegalTokusho | null>(
    null,
  );
  const [defaults, setDefaults] = useState<LegalResponse['defaults'] | null>(
    null,
  );
  const [termsDraft, setTermsDraft] = useState('');
  const [privacyDraft, setPrivacyDraft] = useState('');
  const [faqDraft, setFaqDraft] = useState<SiteLegalFaqItem[]>([]);
  const [tokushoDraft, setTokushoDraft] = useState<TokushoDraft>({
    businessName: '',
    representativeName: '',
    address: '',
    phone: '',
    email: '',
    additionalNote: '',
  });
  const [busyItem, setBusyItem] = useState<ItemKey | null>(null);
  const [feedback, setFeedback] = useState<Partial<Record<ItemKey, string>>>(
    {},
  );
  const [errors, setErrors] = useState<Partial<Record<ItemKey, string>>>({});

  const applyResponse = useCallback((data: LegalResponse) => {
    setStoredTerms(data.termsText ?? null);
    setStoredPrivacy(data.privacyText ?? null);
    setStoredFaq(data.faqItems ?? null);
    setStoredTokusho(data.tokusho ?? null);
    setDefaults(data.defaults);
    setTermsDraft(data.termsText ?? data.defaults.termsText);
    setPrivacyDraft(data.privacyText ?? data.defaults.privacyText);
    setFaqDraft(
      (data.faqItems ?? data.defaults.faqItems).map((item) => ({ ...item })),
    );
    setTokushoDraft(
      data.tokusho
        ? tokushoToDraft(data.tokusho)
        : { ...data.tokushoPrefill, additionalNote: '' },
    );
  }, []);

  const load = useCallback(async () => {
    try {
      const data = (await callApi(
        `/api/events/${eventId}/site-legal`,
      )) as LegalResponse;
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

  const saveItem = useCallback(
    async (item: ItemKey, payload: Record<string, unknown>) => {
      setBusyItem(item);
      setErrors((prev) => ({ ...prev, [item]: '' }));
      setFeedback((prev) => ({ ...prev, [item]: '' }));
      try {
        const data = (await callApi(`/api/events/${eventId}/site-legal`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })) as LegalResponse;
        applyResponse(data);
        setFeedback((prev) => ({
          ...prev,
          [item]: adminText(locale, 'savedMessage'),
        }));
      } catch (e) {
        setErrors((prev) => ({
          ...prev,
          [item]: e instanceof Error ? e.message : '保存に失敗しました',
        }));
      } finally {
        setBusyItem(null);
      }
    },
    [callApi, eventId, applyResponse, locale],
  );

  const toggle = (item: ItemKey) =>
    setOpen((prev) => ({ ...prev, [item]: !prev[item] }));

  const itemHeader = (
    item: ItemKey,
    label: string,
    why: string,
    badge: 'default' | 'edited' | null,
  ) => (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <p style={itemTitleStyle}>
          {label}
          {badge === 'default' && (
            <span style={badgeStyle}>
              {adminText(locale, 'siteLegalDefaultBadge')}
            </span>
          )}
          {badge === 'edited' && (
            <span style={editedBadgeStyle}>
              {adminText(locale, 'siteLegalEditedBadge')}
            </span>
          )}
        </p>
        <button
          type="button"
          style={smallButtonStyle}
          onClick={() => toggle(item)}
        >
          {open[item]
            ? adminText(locale, 'siteLegalClose')
            : adminText(locale, 'siteLegalOpen')}
        </button>
      </div>
      <p style={noteTextStyle}>{why}</p>
    </div>
  );

  const itemFeedback = (item: ItemKey) => (
    <>
      {errors[item] && <p style={errorTextStyle}>{errors[item]}</p>}
      {feedback[item] && <p style={adminFeedbackStyle}>{feedback[item]}</p>}
    </>
  );

  const saveButtons = (
    item: ItemKey,
    onSave: () => void,
    stored: unknown,
    onReset?: () => void,
  ) => (
    <div
      style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}
    >
      <button
        type="button"
        style={primaryButtonStyle}
        disabled={busyItem === item}
        onClick={onSave}
      >
        {adminText(locale, 'saveButton')}
      </button>
      {onReset && stored !== null && (
        <button
          type="button"
          style={dangerButtonStyle}
          disabled={busyItem === item}
          onClick={onReset}
        >
          {adminText(locale, 'siteLegalResetDefault')}
        </button>
      )}
    </div>
  );

  const updateFaq = (index: number, patch: Partial<SiteLegalFaqItem>) =>
    setFaqDraft((prev) =>
      prev.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  const moveFaq = (index: number, delta: number) =>
    setFaqDraft((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const saveTokusho = () => {
    // 電話番号は必須。空のままでは保存しない（サーバーでも検証する）。
    if (!tokushoDraft.phone.trim()) {
      setErrors((prev) => ({
        ...prev,
        tokusho: adminText(locale, 'siteLegalTokushoPhoneRequired'),
      }));
      return;
    }
    void saveItem('tokusho', {
      tokusho: {
        businessName: tokushoDraft.businessName,
        representativeName: tokushoDraft.representativeName,
        address: tokushoDraft.address,
        phone: tokushoDraft.phone,
        email: tokushoDraft.email,
        additionalNote: tokushoDraft.additionalNote,
      },
    });
  };

  return (
    <section style={cardStyle}>
      <h2 style={sectionTitleStyle}>{adminText(locale, 'siteLegalTitle')}</h2>
      <p style={noteTextStyle}>{adminText(locale, 'siteLegalIntro')}</p>
      {loadError && <p style={errorTextStyle}>{loadError}</p>}
      {!loaded && !loadError && (
        <p style={noteTextStyle}>読み込み中…</p>
      )}
      {loaded && defaults && (
        <>
          {/* 利用規約 */}
          <div style={itemBoxStyle}>
            {itemHeader(
              'terms',
              adminText(locale, 'siteLegalTermsLabel'),
              adminText(locale, 'siteLegalTermsWhy'),
              storedTerms === null ? 'default' : 'edited',
            )}
            {open.terms && (
              <div>
                {storedTerms === null && (
                  <p style={defaultNoticeStyle}>
                    {adminText(locale, 'siteLegalDefaultNotice')}
                  </p>
                )}
                <textarea
                  style={textareaStyle}
                  rows={14}
                  value={termsDraft}
                  maxLength={MAX_LEGAL_TERMS_LENGTH}
                  onChange={(e) => setTermsDraft(e.target.value)}
                />
                <p style={noteTextStyle}>
                  {adminText(locale, 'siteCharCount', {
                    count: String(termsDraft.length),
                    max: String(MAX_LEGAL_TERMS_LENGTH),
                  })}
                </p>
                {saveButtons(
                  'terms',
                  () => void saveItem('terms', { termsText: termsDraft }),
                  storedTerms,
                  () => void saveItem('terms', { termsText: null }),
                )}
                {itemFeedback('terms')}
              </div>
            )}
          </div>

          {/* プライバシーポリシー */}
          <div style={itemBoxStyle}>
            {itemHeader(
              'privacy',
              adminText(locale, 'siteLegalPrivacyLabel'),
              adminText(locale, 'siteLegalPrivacyWhy'),
              storedPrivacy === null ? 'default' : 'edited',
            )}
            {open.privacy && (
              <div>
                {storedPrivacy === null && (
                  <p style={defaultNoticeStyle}>
                    {adminText(locale, 'siteLegalDefaultNotice')}
                  </p>
                )}
                <textarea
                  style={textareaStyle}
                  rows={14}
                  value={privacyDraft}
                  maxLength={MAX_LEGAL_PRIVACY_LENGTH}
                  onChange={(e) => setPrivacyDraft(e.target.value)}
                />
                <p style={noteTextStyle}>
                  {adminText(locale, 'siteCharCount', {
                    count: String(privacyDraft.length),
                    max: String(MAX_LEGAL_PRIVACY_LENGTH),
                  })}
                </p>
                {saveButtons(
                  'privacy',
                  () =>
                    void saveItem('privacy', { privacyText: privacyDraft }),
                  storedPrivacy,
                  () => void saveItem('privacy', { privacyText: null }),
                )}
                {itemFeedback('privacy')}
              </div>
            )}
          </div>

          {/* よくある質問 */}
          <div style={itemBoxStyle}>
            {itemHeader(
              'faq',
              adminText(locale, 'siteLegalFaqLabel'),
              adminText(locale, 'siteLegalFaqWhy'),
              storedFaq === null ? 'default' : 'edited',
            )}
            {open.faq && (
              <div>
                {storedFaq === null && (
                  <p style={defaultNoticeStyle}>
                    {adminText(locale, 'siteLegalDefaultNotice')}
                  </p>
                )}
                {faqDraft.map((item, index) => (
                  <div
                    key={index}
                    style={{
                      border: `1px solid ${ADMIN_CARD_BORDER}`,
                      borderRadius: 12,
                      padding: '12px 12px 14px',
                      marginTop: 12,
                    }}
                  >
                    <label style={{ ...labelStyle, marginTop: 0 }}>
                      {adminText(locale, 'siteLegalFaqQuestionLabel')}
                      <input
                        style={inputStyle}
                        type="text"
                        value={item.q}
                        maxLength={MAX_LEGAL_FAQ_QUESTION_LENGTH}
                        onChange={(e) => updateFaq(index, { q: e.target.value })}
                      />
                    </label>
                    <label style={labelStyle}>
                      {adminText(locale, 'siteLegalFaqAnswerLabel')}
                      <textarea
                        style={textareaStyle}
                        rows={3}
                        value={item.a}
                        maxLength={MAX_LEGAL_FAQ_ANSWER_LENGTH}
                        onChange={(e) => updateFaq(index, { a: e.target.value })}
                      />
                    </label>
                    <div
                      style={{
                        display: 'flex',
                        gap: 8,
                        marginTop: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <button
                        type="button"
                        style={smallButtonStyle}
                        disabled={index === 0}
                        onClick={() => moveFaq(index, -1)}
                      >
                        {adminText(locale, 'siteLegalMoveUp')}
                      </button>
                      <button
                        type="button"
                        style={smallButtonStyle}
                        disabled={index === faqDraft.length - 1}
                        onClick={() => moveFaq(index, 1)}
                      >
                        {adminText(locale, 'siteLegalMoveDown')}
                      </button>
                      <button
                        type="button"
                        style={dangerButtonStyle}
                        onClick={() =>
                          setFaqDraft((prev) =>
                            prev.filter((_, i) => i !== index),
                          )
                        }
                      >
                        {adminText(locale, 'siteLegalFaqRemove')}
                      </button>
                    </div>
                  </div>
                ))}
                <div style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    style={smallButtonStyle}
                    disabled={faqDraft.length >= MAX_LEGAL_FAQ_ITEMS}
                    onClick={() =>
                      setFaqDraft((prev) => [...prev, { q: '', a: '' }])
                    }
                  >
                    {adminText(locale, 'siteLegalFaqAdd')}
                  </button>
                </div>
                {saveButtons(
                  'faq',
                  () => void saveItem('faq', { faqItems: faqDraft }),
                  storedFaq,
                  () => void saveItem('faq', { faqItems: null }),
                )}
                {itemFeedback('faq')}
              </div>
            )}
          </div>

          {/* 特定商取引法に基づく表記 */}
          <div style={itemBoxStyle}>
            {itemHeader(
              'tokusho',
              adminText(locale, 'siteLegalTokushoLabel'),
              adminText(locale, 'siteLegalTokushoWhy'),
              storedTokusho === null ? null : 'edited',
            )}
            {open.tokusho && (
              <div>
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoBusinessName')}
                  <input
                    style={inputStyle}
                    type="text"
                    value={tokushoDraft.businessName}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        businessName: e.target.value,
                      }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoRepresentative')}
                  <input
                    style={inputStyle}
                    type="text"
                    value={tokushoDraft.representativeName}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        representativeName: e.target.value,
                      }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoAddress')}
                  <input
                    style={inputStyle}
                    type="text"
                    value={tokushoDraft.address}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        address: e.target.value,
                      }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoPhone')}
                  <input
                    style={inputStyle}
                    type="tel"
                    value={tokushoDraft.phone}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        phone: e.target.value,
                      }))
                    }
                  />
                </label>
                {!tokushoDraft.phone.trim() && (
                  <p style={errorTextStyle}>
                    {adminText(locale, 'siteLegalTokushoPhoneRequired')}
                  </p>
                )}
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoEmail')}
                  <input
                    style={inputStyle}
                    type="email"
                    value={tokushoDraft.email}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        email: e.target.value,
                      }))
                    }
                  />
                </label>
                <label style={labelStyle}>
                  {adminText(locale, 'siteLegalTokushoNote')}
                  <textarea
                    style={textareaStyle}
                    rows={3}
                    value={tokushoDraft.additionalNote}
                    placeholder={adminText(
                      locale,
                      'siteLegalTokushoNotePlaceholder',
                    )}
                    onChange={(e) =>
                      setTokushoDraft((prev) => ({
                        ...prev,
                        additionalNote: e.target.value,
                      }))
                    }
                  />
                </label>
                {saveButtons('tokusho', saveTokusho, storedTokusho)}
                {itemFeedback('tokusho')}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
