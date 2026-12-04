// app/api/events/[eventId]/site-seo/route.ts
// 特設サイト（ポータル）の SEO 設定の取得・保存（主催者本人だけ）。
// 保存先はプロジェクトドキュメントのトップレベル項目
// （siteSeoTitle / siteSeoDescription / siteSeoKeywords）。
// 未設定（null）の項目は自動生成の文面が使われる。編集画面には
// lib/event-site-seo.ts の自動生成文面を初期値として出す。
// 項目ごとに独立して保存でき、明示的な null は「自動に戻す」。
// 検証・正規化は lib/event-site-seo.ts の純粋関数に寄せ、
// updateEvent 経由で保存する（特設サイト設定と同じ経路）。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent, type UpdateEventInput } from '@/lib/event-store';
import {
  buildDefaultSiteSeo,
  normalizeSeoDescription,
  normalizeSeoKeywords,
  normalizeSeoTitle,
} from '@/lib/event-site-seo';

export const dynamic = 'force-dynamic';

interface SiteSeoResponse {
  /** 保存値そのまま（未設定の項目は null = 自動生成） */
  title: string | null;
  description: string | null;
  keywords: string | null;
  /** 編集画面の初期値（未設定の項目を編集し始めるときの自動生成文面） */
  defaults: {
    title: string;
    description: string;
    keywords: string;
  };
}

function buildResponse(event: {
  name: string;
  siteDescription: string;
  gourmetDefinition: string;
  siteSeoTitle: string | null;
  siteSeoDescription: string | null;
  siteSeoKeywords: string | null;
}): SiteSeoResponse {
  return {
    title: event.siteSeoTitle,
    description: event.siteSeoDescription,
    keywords: event.siteSeoKeywords,
    defaults: buildDefaultSiteSeo(event),
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;
  return NextResponse.json(buildResponse(guard.event));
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
  // 明示的な null（と空文字）は「自動に戻す」（未設定化）。
  const patch: UpdateEventInput = {};
  try {
    if ('title' in body) {
      patch.siteSeoTitle = normalizeSeoTitle(body.title);
    }
    if ('description' in body) {
      patch.siteSeoDescription = normalizeSeoDescription(body.description);
    }
    if ('keywords' in body) {
      patch.siteSeoKeywords = normalizeSeoKeywords(body.keywords);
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
    console.error('[site-seo] 保存に失敗:', error);
    return NextResponse.json(
      { error: 'SEO設定の保存に失敗しました' },
      { status: 500 },
    );
  }
  return NextResponse.json(
    buildResponse({
      ...guard.event,
      siteSeoTitle:
        patch.siteSeoTitle !== undefined
          ? patch.siteSeoTitle
          : guard.event.siteSeoTitle,
      siteSeoDescription:
        patch.siteSeoDescription !== undefined
          ? patch.siteSeoDescription
          : guard.event.siteSeoDescription,
      siteSeoKeywords:
        patch.siteSeoKeywords !== undefined
          ? patch.siteSeoKeywords
          : guard.event.siteSeoKeywords,
    }),
  );
}
