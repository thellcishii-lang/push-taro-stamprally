// app/api/events/[eventId]/options/apply/route.ts
// 有料オプション（広告／課金）の申込受付（主催者本人だけ）。
// 確認画面（components/OptionApplyBlock）で条件を確認して確定した
// 場合だけ呼ばれる: body の confirmed: true が無ければ記録も
// メールも作らない。確定したら申込を記録し、契約者と運営の両方へ
// 申込受付メールを送る。決済そのものは本家の契約ページで行う
// （このAPIは決済ページのURLを返すだけ。カード情報には触れない）。
// 既に有効なオプションへの申込は 409 で断る。
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebase-admin';
import { requireEventOwner } from '@/lib/event-auth';
import { findOrganizerByOwnerUid } from '@/lib/organizers';
import {
  HONKE_ACCOUNT_URL,
  OPTION_APPLICATIONS_COLLECTION,
  OPTION_MONTHLY_AMOUNT_CHARGED,
  OPTION_MONTHLY_PRICE_EXCL,
  parseOptionApplyKind,
  sendOptionApplicationEmails,
} from '@/lib/option-apply';

export const dynamic = 'force-dynamic';

export async function POST(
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
  const kind = parseOptionApplyKind(body.kind);
  if (!kind) {
    return NextResponse.json(
      { error: 'オプションの種類が不正です' },
      { status: 400 },
    );
  }
  if (body.confirmed !== true) {
    return NextResponse.json(
      {
        error:
          '申込の確認が必要です。確認画面で条件を確認してから申し込んでください。',
        confirmationRequired: true,
      },
      { status: 409 },
    );
  }

  const organizer = await findOrganizerByOwnerUid(guard.uid);
  if (!organizer) {
    return NextResponse.json(
      { error: '契約情報が見つかりません' },
      { status: 404 },
    );
  }
  const alreadyEnabled =
    kind === 'ads'
      ? organizer.adsOptionEnabled
      : organizer.billingOptionEnabled;
  if (alreadyEnabled) {
    return NextResponse.json(
      { error: 'このオプションは既に有効です' },
      { status: 409 },
    );
  }

  const createdAt = new Date().toISOString();
  const ref = await db
    .collection('events')
    .doc(eventId)
    .collection(OPTION_APPLICATIONS_COLLECTION)
    .add({
      kind,
      eventId,
      eventName: guard.event.name,
      contractId: organizer.contractId,
      organizerEmail: organizer.email,
      priceExcl: OPTION_MONTHLY_PRICE_EXCL,
      amountCharged: OPTION_MONTHLY_AMOUNT_CHARGED,
      createdAt,
    });

  const mails = await sendOptionApplicationEmails({
    kind,
    eventName: guard.event.name,
    eventId,
    contractId: organizer.contractId,
    organizerEmail: organizer.email,
    applicationId: ref.id,
  });

  return NextResponse.json(
    {
      ok: true,
      applicationId: ref.id,
      paymentUrl: HONKE_ACCOUNT_URL,
      mailSent: mails.organizerSent,
    },
    { status: 201 },
  );
}
