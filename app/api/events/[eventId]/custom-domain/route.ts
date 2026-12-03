// app/api/events/[eventId]/custom-domain/route.ts
// 特設サイトの独自ドメイン申請（主催者本人だけ）。
//
// 正は本家 Firestore の customDomains/{hostname} レジストリで、申請・
// 状態取得・解除はすべて本家の受付 API（/api/custom-domains）へ署名付きで
// 中継する（lib/custom-domain-client.ts）。プロジェクトドキュメントには
// 表示用ミラー（customDomain / customDomainStatus）だけを持つ。
// 主催者が Firebase に触ることはない。
import { NextResponse } from 'next/server';
import { requireEventOwner } from '@/lib/event-auth';
import { updateEvent } from '@/lib/event-store';
import {
  isReservedCustomDomainHostname,
  isValidCustomDomainHostname,
  normalizeCustomDomainHostname,
} from '@/lib/custom-domain';
import {
  applyCustomDomain,
  fetchCustomDomainStatus,
  removeCustomDomain,
  CustomDomainHonkeError,
} from '@/lib/custom-domain-client';

export const dynamic = 'force-dynamic';

/** 本家エラーをコンソール向けに変換する（4xx はそのまま、それ以外は 502）。 */
function honkeErrorResponse(error: unknown) {
  if (error instanceof CustomDomainHonkeError) {
    const status =
      error.status >= 400 && error.status < 500 ? error.status : 502;
    return NextResponse.json({ error: error.message }, { status });
  }
  console.error('[custom-domain] 本家連携に失敗:', error);
  return NextResponse.json(
    { error: '本家への連携に失敗しました' },
    { status: 502 },
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const mirror = {
    customDomain: guard.event.customDomain,
    customDomainStatus: guard.event.customDomainStatus,
  };
  if (!mirror.customDomain) {
    return NextResponse.json({ domain: null, ...mirror });
  }

  try {
    const info = await fetchCustomDomainStatus(mirror.customDomain);
    if (!info) {
      // 本家レジストリに無い（削除された等）。ミラーはそのまま返し、
      // 表示はミラー状態に委ねる（勝手に消さない）。
      return NextResponse.json({ domain: null, ...mirror });
    }
    if (info.status !== mirror.customDomainStatus) {
      await updateEvent(eventId, { customDomainStatus: info.status });
    }
    return NextResponse.json({
      domain: info,
      customDomain: info.hostname,
      customDomainStatus: info.status,
    });
  } catch (error) {
    // 状態照会の失敗で設定画面を止めない。ミラーだけ返す。
    console.error('[custom-domain] 状態取得に失敗:', error);
    return NextResponse.json({ domain: null, ...mirror });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const hostname =
    typeof body.hostname === 'string'
      ? normalizeCustomDomainHostname(body.hostname)
      : null;
  if (!hostname || !isValidCustomDomainHostname(hostname)) {
    return NextResponse.json(
      { error: 'ドメイン名の形式が正しくありません（例: rally.example.com）' },
      { status: 400 },
    );
  }
  if (isReservedCustomDomainHostname(hostname)) {
    return NextResponse.json(
      { error: 'そのドメインは登録できません' },
      { status: 400 },
    );
  }

  const current = guard.event.customDomain;
  const currentStatus = guard.event.customDomainStatus;
  if (current && currentStatus !== 'disabled' && current !== hostname) {
    return NextResponse.json(
      {
        error:
          '既に別のドメインが申請されています。先に解除してから申請してください',
      },
      { status: 409 },
    );
  }

  try {
    const info = await applyCustomDomain({
      siteId: eventId,
      hostname,
      ownerUid: guard.uid,
    });
    await updateEvent(eventId, {
      customDomain: info.hostname,
      customDomainStatus: info.status,
    });
    return NextResponse.json({
      domain: info,
      customDomain: info.hostname,
      customDomainStatus: info.status,
    });
  } catch (error) {
    return honkeErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const guard = await requireEventOwner(request, eventId);
  if ('error' in guard) return guard.error;

  const hostname = guard.event.customDomain;
  if (!hostname) {
    return NextResponse.json(
      { error: '申請中のドメインがありません' },
      { status: 400 },
    );
  }

  try {
    const { apiDeleted } = await removeCustomDomain(hostname);
    await updateEvent(eventId, { customDomainStatus: 'disabled' });
    return NextResponse.json({
      ok: true,
      apiDeleted,
      customDomain: hostname,
      customDomainStatus: 'disabled',
    });
  } catch (error) {
    return honkeErrorResponse(error);
  }
}
