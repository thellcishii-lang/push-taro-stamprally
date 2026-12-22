// app/api/portal/link-url/route.ts
// 共通ポータル（push-taro.com）への連携 URL を本人に渡す。
// 来場者画面の「連携」はここで受け取った URL へ遷移する。本家側の
// セッション発行（/api/portal/session）が、link_product / link_key から
// 共通会員へこのアプリの本人キーを紐付けて /portal へ戻すため、
// ポータルを1つ作れば各アプリの参加先が一気に入る形になる。
//
// link_key はタイル同期の identityKey と必ず同じキーにすること:
// - eventId が渡されたら、そのプロジェクトの登録本人キーで導く
//   （SMS 認証は電話番号ハッシュ、端末認証は別名解決済みの端末キー。
//   registration-status の同期と同じ memberIdFromRequest を使う）。
// - eventId が無ければ端末キー（別名解決済み）で導く。
// 本人キーを付けられない場合は素の入口を返さない。キー無しで開くと
// 本家はクッキーが無い場合に別の共通会員を作ってしまうため、401 を
// 返して画面側では遷移させない。
import { NextResponse } from 'next/server';
import { resolvePortalMember } from '@/lib/portal';
import { memberIdFromRequest } from '@/lib/event-member-auth';
import { buildUnifiedPortalSessionUrl } from '@/lib/portal-link';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    eventId?: unknown;
  };
  const eventId =
    typeof body.eventId === 'string' && body.eventId ? body.eventId : null;

  if (eventId) {
    const auth = await memberIdFromRequest(request, eventId);
    if ('error' in auth) return auth.error;
    return NextResponse.json({
      url: buildUnifiedPortalSessionUrl(auth.memberId),
    });
  }

  const auth = await resolvePortalMember(request);
  if (!auth) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }
  return NextResponse.json({
    url: buildUnifiedPortalSessionUrl(auth.memberId),
  });
}
