// app/api/ai/v1/me/route.ts
// 参加店・協賛の自分専用キー: キーだけで自分の所属を返す発見入口。
// キーが指す本人（プロジェクト・種類・名前）と、そのキーでできる
// ことの範囲だけを返す。他店やプロジェクト設定は一切出さない。
import { NextResponse } from 'next/server';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import { getAdvertiserPageState } from '@/lib/event-ads';
import { db } from '@/lib/firebase-admin';
import { missingLpSlots } from '@/lib/event-lp-page';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { exhibitor, event } = guard;
  // ページの形（ベーシック／LP風）とLPスロットの不足。参加店・協賛とも
  // （チェックポイントはLPページを持たない）。
  const advertiserState =
    exhibitor.kind === 'advertiser'
      ? await getAdvertiserPageState(db, guard.eventId, exhibitor.id)
      : null;
  const lpMissing =
    exhibitor.kind === 'advertiser'
      ? missingLpSlots(exhibitor.lpPage, 'advertiser', {
          url: advertiserState?.page.linkUrl,
        })
      : exhibitor.kind === 'shop'
        ? missingLpSlots(exhibitor.lpPage, 'shop')
        : [];
  return NextResponse.json({
    event: { id: guard.eventId, name: event.name },
    exhibitor: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      pageStyle: exhibitor.pageStyle,
      lpPage: exhibitor.lpPage,
      lpMissing,
    },
    // このキーでできること（自分のレコードだけ）。
    // 自店クーポンの作成・編集・削除もこのキーで扱う（参加店のみ。
    // 投稿方式の判定は店舗専用ページと同じ lib の判定を通す）。
    scope:
      exhibitor.kind === 'advertiser'
        ? ['advertiserPage', 'pageStyle', 'lpPage', 'adDraft']
        : ['shopProfile', 'pageStyle', 'lpPage', 'coupons'],
  });
}
