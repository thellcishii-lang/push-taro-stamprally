// app/api/events/[eventId]/site-legal/route.ts
// 特設サイト（ポータル）の法務ページの取得・保存（主催者本人だけ）。
// 保存先はプロジェクトドキュメントのトップレベル項目
// （siteLegalTermsText / siteLegalPrivacyText / siteLegalFaqItems /
// siteLegalTokusho）。未設定（null）の項目は本家がデフォルトで表示し、
// 編集画面には lib/event-site-legal.ts のデフォルト文を初期値として出す。
// 項目ごとに独立して保存できる（特商法だけ電話番号必須で検証する）。
// 検証・正規化は lib/event-site-legal.ts の純粋関数に寄せ、
// updateEvent 経由で保存する（特設サイト設定と同じ経路）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent, type UpdateEventInput } from '@/lib/event-store';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import {
  DEFAULT_SITE_LEGAL_FAQ_ITEMS,
  DEFAULT_SITE_LEGAL_PRIVACY_TEXT,
  DEFAULT_SITE_LEGAL_TERMS_TEXT,
  normalizeLegalFaqItems,
  normalizeLegalPrivacyText,
  normalizeLegalTermsText,
  normalizeLegalTokusho,
  type SiteLegalFaqItem,
  type SiteLegalTokusho,
} from '@/lib/event-site-legal';

export const dynamic = 'force-dynamic';

/** 特商法フォームの初期値候補（契約者レコードからの引き写し）。 */
interface TokushoPrefill {
  businessName: string;
  representativeName: string;
  address: string;
  phone: string;
  email: string;
}

interface SiteLegalResponse {
  termsText: string | null;
  privacyText: string | null;
  faqItems: SiteLegalFaqItem[] | null;
  tokusho: SiteLegalTokusho | null;
  /** 編集画面の初期値（未設定の項目を編集し始めるときのデフォルト文） */
  defaults: {
    termsText: string;
    privacyText: string;
    faqItems: SiteLegalFaqItem[];
  };
  /** 特商法が未設定のときのフォーム初期値（契約者レコード由来） */
  tokushoPrefill: TokushoPrefill;
}

function currentValues(event: {
  siteLegalTermsText: string | null;
  siteLegalPrivacyText: string | null;
  siteLegalFaqItems: SiteLegalFaqItem[] | null;
  siteLegalTokusho: SiteLegalTokusho | null;
}): Omit<SiteLegalResponse, 'defaults' | 'tokushoPrefill'> {
  return {
    termsText: event.siteLegalTermsText,
    privacyText: event.siteLegalPrivacyText,
    faqItems: event.siteLegalFaqItems,
    tokusho: event.siteLegalTokusho,
  };
}

async function buildResponse(event: {
  ownerUid: string;
  siteLegalTermsText: string | null;
  siteLegalPrivacyText: string | null;
  siteLegalFaqItems: SiteLegalFaqItem[] | null;
  siteLegalTokusho: SiteLegalTokusho | null;
}): Promise<SiteLegalResponse> {
  const organizer = await findOrganizerByOwnerUid(event.ownerUid).catch(
    () => null,
  );
  return {
    ...currentValues(event),
    defaults: {
      termsText: DEFAULT_SITE_LEGAL_TERMS_TEXT,
      privacyText: DEFAULT_SITE_LEGAL_PRIVACY_TEXT,
      faqItems: DEFAULT_SITE_LEGAL_FAQ_ITEMS,
    },
    tokushoPrefill: {
      businessName: organizer?.companyName ?? '',
      representativeName: '',
      address: organizer?.address ?? '',
      phone: organizer?.phone ?? '',
      email: organizer?.email ?? '',
    },
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json(await buildResponse(guard.event));
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'リクエスト形式が不正です' },
      { status: 400 },
    );
  }

  // 項目ごとに独立して保存する。キーが無い項目は変更しない。
  // 明示的な null は「デフォルトに戻す」（未設定化）。
  const patch: UpdateEventInput = {};
  try {
    if ('termsText' in body) {
      patch.siteLegalTermsText = normalizeLegalTermsText(body.termsText);
    }
    if ('privacyText' in body) {
      patch.siteLegalPrivacyText = normalizeLegalPrivacyText(body.privacyText);
    }
    if ('faqItems' in body) {
      patch.siteLegalFaqItems = normalizeLegalFaqItems(body.faqItems);
    }
    if ('tokusho' in body) {
      patch.siteLegalTokusho = normalizeLegalTokusho(body.tokusho);
    }
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : '入力内容が不正です',
      },
      { status: 400 },
    );
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json(
      { error: '保存する項目がありません' },
      { status: 400 },
    );
  }

  try {
    await updateEvent(eventId, patch);
  } catch (error) {
    console.error('[site-legal] 保存に失敗:', error);
    return NextResponse.json(
      { error: '法務ページの保存に失敗しました' },
      { status: 500 },
    );
  }
  return NextResponse.json(
    await buildResponse({ ...guard.event, ...mergedEvent(guard.event, patch) }),
  );
}

/** 保存後のイベント像（レスポンス用にパッチを当てたもの）。 */
function mergedEvent(
  event: {
    siteLegalTermsText: string | null;
    siteLegalPrivacyText: string | null;
    siteLegalFaqItems: SiteLegalFaqItem[] | null;
    siteLegalTokusho: SiteLegalTokusho | null;
  },
  patch: UpdateEventInput,
): typeof event {
  return {
    siteLegalTermsText:
      patch.siteLegalTermsText !== undefined
        ? patch.siteLegalTermsText
        : event.siteLegalTermsText,
    siteLegalPrivacyText:
      patch.siteLegalPrivacyText !== undefined
        ? patch.siteLegalPrivacyText
        : event.siteLegalPrivacyText,
    siteLegalFaqItems:
      patch.siteLegalFaqItems !== undefined
        ? patch.siteLegalFaqItems
        : event.siteLegalFaqItems,
    siteLegalTokusho:
      patch.siteLegalTokusho !== undefined
        ? patch.siteLegalTokusho
        : event.siteLegalTokusho,
  };
}
