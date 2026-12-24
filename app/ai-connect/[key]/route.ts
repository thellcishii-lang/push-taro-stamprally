// app/ai-connect/[key]/route.ts
// AI連携URL（/ai-connect/{token}）。キー発行時に画面へ出る1つのURLで、
// 主催者（参加店・協賛も同じ）はこれをコピーして自分の AI に渡すだけ。
// AI が開くと、元の「接続メッセージ」（buildAiConnectionMessage /
// buildExhibitorAiConnectionMessage）がそのまま返る。ガイドURL・
// 実プロジェクトID入りのベースURL・キーと X-AI-Key ヘッダ・
// setup-status の最初の一手・ガイド付きセットアップの指示・
// 明示のID行だけの文で、見出し・注意書き・ガイド全文など
// それ以外のものは一切足さない。
// 既定は text/plain。Accept に text/html を含む取得（ブラウザや
// HTML前提の取得ツール）には、同じ本文を <pre> に入れた最小の
// HTML で返す（見える本文は平文と同一）。
//
// ワンタイム（2026-12-24 石井さん）:
// - 開けるのは1度だけ・発行から24時間以内だけ。最初に開いたAIだけが
//   全部をその1回の取得で読める（lib/ai-connect-token.ts が原子的に
//   消費し、その応答でだけ新しいキー平文を渡す）。
// - 2回目・期限切れ・失効済み・存在しないトークンは、理由を区別せず
//   同じ 404 の平文だけを返す（プロジェクトやキーの存在を漏らさない。
//   提示されたトークンも本文に映さない）。
// - HEAD とプリフェッチ（Sec-Purpose / Purpose: prefetch 等）では
//   消費しない（リンクプレビューや先読みで使えなくならないように、
//   同じ 404 を返して消費は本当の取得まで取っておく）。
// - noindex / nofollow、Cache-Control: no-store、Referrer-Policy:
//   no-referrer で、検索・キャッシュ・参照元にトークンを残さない。
// - 取得だけではレート制限を消費せず、最終利用時刻も更新しない
//   （説明を読む行為はAPI利用ではない）。
// - ここで返すキーは発行したキーそのもの（消費で差し替えない。
//   lib/ai-connect-token.ts の暗号化保存）。発行画面には連携URL
//   だけを出し、接続メッセージやキーは表示しない。
import { db } from '@/lib/firebase-admin';
import { consumeAiConnectToken } from '@/lib/ai-connect-token';
import {
  buildAiConnectionMessage,
  buildExhibitorAiConnectionMessage,
} from '@/lib/event-ai-edit-guide';
import { resolveAppOrigin } from '@/lib/app-origin';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
} as const;

const NOT_FOUND_BODY = [
  'この連携URLは使えません。',
  'すでに開かれているか、期限が切れているか、URLが間違っている可能性があります。',
  '発行した人に、新しいAI連携URLを発行して渡し直してもらってください。',
  '',
].join('\n');

function plain(body: string, status: number): Response {
  return new Response(body, { status, headers: HEADERS });
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * 成功応答だけ、Accept に応じて HTML でも返す（本文は同一）。
 * 404・503 は形式によらず同じ平文に倒す（理由を区別しないため）。
 */
function page(request: Request, body: string): Response {
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  if (!accept.includes('text/html')) return plain(body, 200);
  const html = [
    '<!doctype html>',
    '<html lang="ja"><head><meta charset="utf-8">',
    '<meta name="robots" content="noindex, nofollow"></head>',
    `<body><pre>${escapeHtml(body)}</pre></body></html>`,
    '',
  ].join('\n');
  return new Response(html, {
    status: 200,
    headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

/** プリフェッチ・先読みの取得かどうか（消費してはいけない取得）。 */
function isPrefetch(request: Request): boolean {
  const purpose = (
    request.headers.get('sec-purpose') ??
    request.headers.get('purpose') ??
    ''
  ).toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) {
    return true;
  }
  if (request.headers.get('x-purpose')?.toLowerCase().includes('prefetch')) {
    return true;
  }
  if (request.headers.get('next-router-prefetch') === '1') return true;
  return false;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  const { key: rawToken } = await params;
  let token = '';
  try {
    token = decodeURIComponent(rawToken ?? '').trim();
  } catch {
    token = '';
  }
  // トークンの形から外れるものは照合せず同じ 404 に倒す
  // （発行トークンは base64url。空白や長すぎる値はトークンではない）。
  // プリフェッチ・先読みでも消費せず同じ 404 に倒す。
  if (!token || token.length > 200 || /\s/.test(token) || isPrefetch(request)) {
    return plain(NOT_FOUND_BODY, 404);
  }

  // ベースURLは、AI がこのページを開いたのと同じ origin で組み立てる
  // （画面でコピーしたURLのホストと一致させる）。
  let origin = resolveAppOrigin();
  try {
    origin = new URL(request.url).origin;
  } catch {
    // request.url が読めない場合は公開 origin に倒す
  }

  try {
    const consumed = await consumeAiConnectToken(db, token);
    if (!consumed) return plain(NOT_FOUND_BODY, 404);
    if (consumed.kind === 'organizer') {
      return page(
        request,
        buildAiConnectionMessage({
          origin,
          eventId: consumed.eventId,
          key: consumed.key,
        }),
      );
    }
    return page(
      request,
      buildExhibitorAiConnectionMessage({
        origin,
        kind: consumed.exhibitorKind ?? 'shop',
        key: consumed.key,
        eventId: consumed.eventId,
        exhibitorId: consumed.exhibitorId,
      }),
    );
  } catch (error) {
    // トークン・キーはログに残さない。詳細も本文に出さない。
    // 消費トランザクションが失敗した場合は未消費のままなので、
    // もう一度開けばよい。
    console.error(
      '[ai-connect] 接続情報の取得に失敗しました:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return plain(
      'いま接続情報を取得できません。時間をおいて、もう一度このURLを開いてください。\n',
      503,
    );
  }
}

/**
 * HEAD では消費しない（Next.js は HEAD 未定義だと GET を実行して
 * しまうため、明示的に同じ 404 を返して消費を防ぐ）。
 */
export async function HEAD() {
  return plain(NOT_FOUND_BODY, 404);
}
