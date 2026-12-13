// app/api/ai/v1/me/route.ts
// 参加店・協賛の自分専用キー: キーだけで自分の所属を返す発見入口。
// キーが指す本人（プロジェクト・種類・名前）と、そのキーでできる
// ことの範囲だけを返す。他店やプロジェクト設定は一切出さない。
import { NextResponse } from 'next/server';
import { requireExhibitorAiKey } from '@/lib/event-auth';
import { getAdvertiserPageState } from '@/lib/event-ads';
import { db } from '@/lib/firebase-admin';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guard = await requireExhibitorAiKey(request);
  if ('error' in guard) return guard.error;
  const { exhibitor, event } = guard;
  // 協賛ページの形（ベーシック／LP風）。協賛のみ。
  const pageStyle =
    exhibitor.kind === 'advertiser'
      ? (await getAdvertiserPageState(db, guard.eventId, exhibitor.id))
          .pageStyle
      : undefined;
  return NextResponse.json({
    event: { id: guard.eventId, name: event.name },
    exhibitor: {
      id: exhibitor.id,
      kind: exhibitor.kind,
      name: exhibitor.name,
      ...(pageStyle ? { pageStyle } : {}),
    },
    // このキーでできること（自分のレコードだけ）。
    // 自店クーポンの作成・編集・削除もこのキーで扱う（参加店のみ。
    // 投稿方式の判定は店舗専用ページと同じ lib の判定を通す）。
    scope:
      exhibitor.kind === 'advertiser'
        ? ['advertiserPage', 'pageStyle', 'adDraft']
        : ['shopProfile', 'coupons'],
  });
}
