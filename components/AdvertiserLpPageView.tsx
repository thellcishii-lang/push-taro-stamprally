'use client';

// components/AdvertiserLpPageView.tsx
// 広告主ページのLP風描画（pageStyle: 'lp'）。2026-12-21 の LP
// モックの意匠で、スロット（lib/event-lp-page.ts）を段ごとに描く:
// ヒーロー（写真・広告主名・キャッチ）→ ご紹介 → 魅力3点 →
// 料金プラン → アクセス → 掲載中の広告（クーポン取得の導線は
// 既存の AdCard のまま）→ CTA → フッター＋下部固定バー。
// 空の段は見出しごと出さない。魅力スロットが空のときは魅力の段を出さない。
// preview=true のときはリンクをたどれない見た目だけの要素にする。
// 見た目は app/globals.css の .lpp-* が担う。
import type { Locale } from '@/lib/i18n';
import { uiText } from '@/lib/ui-text';
import { AdCard, type PublicAdvertiserView } from '@/components/AdvertiserViews';
import LpReveal from '@/components/LpReveal';

function fmtYen(locale: Locale, amount: number): string {
  const grouped = amount.toLocaleString('ja-JP');
  return locale === 'en' ? `¥${grouped}` : `${grouped}円`;
}

function SectionHead({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div className="lpp-sec-head">
      <p className="lpp-eyebrow">{eyebrow}</p>
      <h2 className="lpp-sec-title">{title}</h2>
      <div className="lpp-rule" />
    </div>
  );
}

interface BenefitBlock {
  title: string;
  body: string;
  imageUrl: string | null;
  dataTags: string[];
}

export default function AdvertiserLpPageView({
  eventId,
  locale,
  eventName,
  advertiser,
  preview = false,
}: {
  eventId: string;
  locale: Locale;
  eventName: string;
  advertiser: PublicAdvertiserView;
  preview?: boolean;
}) {
  const ad = advertiser.ad;
  const lp = advertiser.lpPage ?? null;
  const slots = lp?.advertiser ?? null;
  // 町おこしには会社情報の公開項目が無いため、紹介文と公式リンクだけを
  // 会社情報相当として使う（住所・電話は出さない）
  const company = {
    address: '',
    phone: null as string | null,
    url: advertiser.linkUrl,
    overview: advertiser.description,
    email: null as string | null,
  };
  const catchCopy =
    lp?.catchCopy?.trim() ||
    (ad?.title.trim() && ad.title.trim() !== advertiser.name
      ? ad.title.trim()
      : '');

  const plans = slots?.plans ?? [];
  const pricedPlans = plans.filter(
    (plan): plan is typeof plan & { price: number } => plan.price !== null,
  );
  const cheapestPlan =
    pricedPlans.length > 0
      ? pricedPlans.reduce((a, b) => (b.price < a.price ? b : a))
      : null;

  const slotBenefits: BenefitBlock[] = (slots?.benefits ?? []).filter(
    (b) => b.title.trim() || b.body.trim() || b.imageUrl || b.dataTags.length > 0,
  );
  const benefits: BenefitBlock[] = slotBenefits;

  const access = slots?.access;
  const accessRows: { label: string; value: string }[] = [];
  if (company?.address?.trim())
    accessRows.push({
      label: uiText(locale, 'lpAddressLabel'),
      value: company.address,
    });
  if (access?.transport.trim())
    accessRows.push({
      label: uiText(locale, 'lpAccessLabel'),
      value: access.transport,
    });
  if (access?.busTimes.trim())
    accessRows.push({
      label: uiText(locale, 'lpBusTimesLabel'),
      value: access.busTimes,
    });
  if (access?.hours.trim())
    accessRows.push({ label: uiText(locale, 'lpHours'), value: access.hours });

  const cta = slots?.cta;
  const ctaUrl = cta?.buttonUrl || company?.url || null;
  const ctaLabel = cta?.buttonLabel.trim() || uiText(locale, 'adOfficialLink');
  const showCta = Boolean(
    cta?.heading.trim() || cta?.body.trim() || ctaUrl || company?.phone,
  );
  const ctaHeading = cta?.heading.trim() || uiText(locale, 'lpCtaTitle');

  // 掲載中の広告はベーシックと同じ条件（掲載中の広告があるとき）で出す。
  const showAdsBlock = Boolean(ad);

  const heroChips: string[] = [];
  if (access?.transport.trim()) heroChips.push(access.transport.trim());
  if (cheapestPlan)
    heroChips.push(
      `${cheapestPlan.name} ${fmtYen(locale, cheapestPlan.price)}`,
    );
  if (company?.phone) heroChips.push(company.phone);

  const ctaButton = (className: string) => {
    if (!ctaUrl) return null;
    if (preview) return <span className={className}>{ctaLabel}</span>;
    return (
      <a
        href={ctaUrl}
        target="_blank"
        rel="noreferrer"
        className={className}
      >
        {ctaLabel}
      </a>
    );
  };
  const stickyButton = () => {
    if (ctaUrl) return ctaButton('lpp-btn lpp-btn--gold');
    if (company?.phone) {
      return preview ? (
        <span className="lpp-btn lpp-btn--gold">{company.phone}</span>
      ) : (
        <a href={`tel:${company.phone}`} className="lpp-btn lpp-btn--gold">
          {company.phone}
        </a>
      );
    }
    return null;
  };

  return (
    <div className="lpp-root">
      {/* ヒーロー */}
      <header className="lpp-hero lpp-hero--ad">
        {(advertiser.imageUrl || ad?.imageUrl) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={advertiser.imageUrl ?? ad?.imageUrl ?? ''} alt="" className="lpp-hero-img" />
        )}
        <div className="lpp-hero-shade" />
        {eventName && (
          <div className="lpp-hero-top">
            <span className="lpp-hero-badge">{eventName}</span>
          </div>
        )}
        <div className="lpp-hero-body">
          <LpReveal>
            <h1 className="lpp-hero-title">{advertiser.name}</h1>
          </LpReveal>
          {catchCopy && (
            <LpReveal delay={1}>
              <p className="lpp-hero-catch">{catchCopy}</p>
            </LpReveal>
          )}
          {heroChips.length > 0 && (
            <LpReveal delay={2}>
              <div className="lpp-hero-meta">
                {heroChips.map((chip, index) => (
                  <span key={index}>{chip}</span>
                ))}
              </div>
            </LpReveal>
          )}
        </div>
      </header>

      <div className="lpp-backrow">
        {preview ? (
          <span className="lpp-backlink">
            ← {uiText(locale, 'backToAdsList')}
          </span>
        ) : (
          <a href={`/e/${eventId}/ads`} className="lpp-backlink">
            ← {uiText(locale, 'backToAdsList')}
          </a>
        )}
      </div>

      {/* ご紹介 */}
      {company?.overview?.trim() && (
        <section className="lpp-sec">
          <LpReveal>
            <SectionHead
              eyebrow="ABOUT"
              title={uiText(locale, 'lpAboutTitle')}
            />
          </LpReveal>
          <LpReveal>
            <p className="lpp-lead">{company.overview}</p>
          </LpReveal>
        </section>
      )}

      {/* 魅力 */}
      {benefits.length > 0 && (
        <section
          className={
            company?.overview?.trim() ? 'lpp-sec lpp-sec--tight' : 'lpp-sec'
          }
        >
          <LpReveal>
            <SectionHead
              eyebrow="POINTS"
              title={uiText(locale, 'lpBenefitsTitle')}
            />
          </LpReveal>
          {benefits.map((benefit, index) => (
            <LpReveal key={index}>
              <article className="lpp-benefit">
                {benefit.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={benefit.imageUrl}
                    alt=""
                    className="lpp-benefit-img"
                  />
                )}
                <p className="lpp-benefit-no">
                  POINT {String(index + 1).padStart(2, '0')}
                </p>
                {benefit.title && (
                  <h3 className="lpp-benefit-title">{benefit.title}</h3>
                )}
                {benefit.body && (
                  <p className="lpp-benefit-body">{benefit.body}</p>
                )}
                {benefit.dataTags.length > 0 && (
                  <div className="lpp-benefit-tags">
                    {benefit.dataTags.map((tag, tagIndex) => (
                      <span key={tagIndex}>{tag}</span>
                    ))}
                  </div>
                )}
              </article>
            </LpReveal>
          ))}
        </section>
      )}

      {/* 料金プラン */}
      {plans.length > 0 && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <SectionHead
              eyebrow="PLANS"
              title={uiText(locale, 'lpPlansTitle')}
            />
          </LpReveal>
          <LpReveal>
            <div className="lpp-plans">
              {plans.map((plan, index) => (
                <div
                  key={index}
                  className={
                    plan.recommended ? 'lpp-plan lpp-plan--rec' : 'lpp-plan'
                  }
                >
                  <h3 className="lpp-plan-name">
                    {plan.name}
                    {plan.recommended && (
                      <span className="lpp-tag lpp-tag--gold">
                        {uiText(locale, 'lpRecommended')}
                      </span>
                    )}
                  </h3>
                  {plan.description && (
                    <p className="lpp-plan-desc">{plan.description}</p>
                  )}
                  {plan.price !== null && (
                    <div className="lpp-plan-price">
                      {plan.priceBefore !== null &&
                        plan.priceBefore > plan.price && (
                          <span className="lpp-price-old">
                            {fmtYen(locale, plan.priceBefore)}
                          </span>
                        )}
                      <span className="lpp-plan-amt">
                        {fmtYen(locale, plan.price)}
                      </span>
                      {plan.unit && (
                        <span className="lpp-plan-unit">{plan.unit}</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </LpReveal>
        </section>
      )}

      {/* アクセス */}
      {accessRows.length > 0 && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <SectionHead
              eyebrow="ACCESS"
              title={uiText(locale, 'lpAccessTitle')}
            />
          </LpReveal>
          <LpReveal>
            <dl className="lpp-info">
              {accessRows.map((row, index) => (
                <div key={index} className="lpp-info-row">
                  <dt className="lpp-info-dt">{row.label}</dt>
                  <dd className="lpp-info-dd">{row.value}</dd>
                </div>
              ))}
            </dl>
          </LpReveal>
        </section>
      )}

      {/* 掲載中の広告・クーポン */}
      {showAdsBlock && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <SectionHead
              eyebrow="AD"
              title={uiText(locale, 'advertiserPageAds')}
            />
          </LpReveal>
          <LpReveal>
            {ad && <AdCard eventId={eventId} ad={ad} locale={locale} />}
          </LpReveal>
        </section>
      )}

      {/* CTA */}
      {showCta && (
        <section className="lpp-sec lpp-sec--tight">
          <LpReveal>
            <div className="lpp-adcta">
              <h3 className="lpp-adcta-title">{ctaHeading}</h3>
              {cta?.body.trim() && (
                <p className="lpp-adcta-body">{cta.body}</p>
              )}
              {ctaButton('lpp-btn lpp-btn--gold')}
              {company?.phone &&
                (preview ? (
                  <span className="lpp-adcta-tel">{company.phone}</span>
                ) : (
                  <a href={`tel:${company.phone}`} className="lpp-adcta-tel">
                    {company.phone}
                  </a>
                ))}
              {company?.email &&
                (preview ? (
                  <span className="lpp-adcta-mail">{company.email}</span>
                ) : (
                  <a
                    href={`mailto:${company.email}`}
                    className="lpp-adcta-mail"
                  >
                    {company.email}
                  </a>
                ))}
            </div>
          </LpReveal>
        </section>
      )}

      <footer className="lpp-footer lpp-footer--ad">
        <p className="lpp-footer-name">{advertiser.name}</p>
        {(eventName || company?.address?.trim()) && (
          <p className="lpp-footer-sub">
            {[company?.address?.trim(), eventName]
              .filter(Boolean)
              .join('\n')}
          </p>
        )}
      </footer>

      {/* 下部固定バー */}
      {plans.length > 0 && stickyButton() && (
        <div className="lpp-sticky">
          {cheapestPlan && (
            <div className="lpp-sticky-price">
              <p className="lpp-sticky-label">{cheapestPlan.name}</p>
              <span className="lpp-price-new lpp-sticky-now">
                {fmtYen(locale, cheapestPlan.price)}
              </span>
            </div>
          )}
          {stickyButton()}
        </div>
      )}
    </div>
  );
}
