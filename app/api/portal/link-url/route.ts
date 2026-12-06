// app/api/portal/link-url/route.ts
// 共通ポータル（push-taro.com）への連携 URL を本人に渡す。
// 来場者画面の「連携」はここで受け取った URL へ遷移する。本家側の
// セッション発行（/api/portal/session）が、link_product / link_key から
// 共通会員へこのアプリの本人キーを紐付けて /portal へ戻すため、
// ポータルを1つ作れば各アプリの参加先が一気に入る形になる。
// 本人確認はお客さんポータルと同じ memberId（端末認証の ID トークンから
// 導く。SMS 認証の契約では導けないため 401）。
import { NextResponse } from 'next/server';
import { resolvePortalMember } from '@/lib/portal';
import {
  PORTAL_SESSION_URL,
  buildUnifiedPortalSessionUrl,
} from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const auth = await resolvePortalMember(request);
  if (!auth) {
    // 本人キーを付けられない場合は、素の入口だけを返す（共通ポータル
    // 自体は開ける。紐付けは他のアプリ・機会からでも行える）。
    return NextResponse.json({ url: PORTAL_SESSION_URL });
  }
  return NextResponse.json({
    url: buildUnifiedPortalSessionUrl(auth.memberId),
  });
}
