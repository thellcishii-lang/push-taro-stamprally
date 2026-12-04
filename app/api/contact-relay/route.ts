// 本家 → スタンプラリー のお問い合わせ中継API。
//
// 特設サイト（本家 push-taro.com）のお問い合わせフォームから送信された
// 内容を、主催者宛にメールで中継する。処理本体は lib/contact-relay.ts。
//
// 認証は連携API共通の HMAC 署名（lib/provisioning-auth.ts）:
// - X-Event-Key-Id / X-Event-Timestamp / X-Event-Signature
// 生の本文で署名を検証してから JSON を読む。
import { NextResponse } from 'next/server';
import { verifyProvisioningRequest } from '@/lib/provisioning-auth';
import {
  enforceContactRelayRateLimit,
  relayContactMessage,
  validateContactRelayInput,
} from '@/lib/contact-relay';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const verified = await verifyProvisioningRequest(request, rawBody);
  if (!verified) {
    return NextResponse.json({ error: '署名検証に失敗しました' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'リクエスト形式が不正です' }, { status: 400 });
  }

  const validation = validateContactRelayInput(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const retryAfter = await enforceContactRelayRateLimit(validation.input.eventId);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: '送信回数の上限に達しました。しばらくしてからお試しください' },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }

  const result = await relayContactMessage(validation.input);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}
