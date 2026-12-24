// app/ai-connect/[key]/route.ts
// AI連携URL（/ai-connect/{token}）。DX-taro と同じ入口の形:
// このURL自体が API ベースURLで、続きにパス（/setup-status 等）を
// 付けて叩く（中継は app/ai-connect/[key]/[...path]/route.ts、
// 認証ヘッダー不要）。ページ本文は最初に開いてから30分以内なら
// 何度でも開け、30分を過ぎると本文は表示されなくなるが、ベースURL
// での接続はキーが失効するまで使える（町おこし #100〜#102 の移植。
// 2026-12-24 石井さん「他のにも同じように入れよう」）。
//
// セキュリティ:
// - 認証はURL内のトークンそのもの。サーバー側で保存済みハッシュと
//   照合し、キー平文は本文表示猶予内の応答と内部中継でのみ使う。
// - 無効・未開封のまま24時間経過・失効済みは、理由を区別せず同じ
//   404 の平文だけを返す（提示されたトークンも本文に映さない）。
// - HEAD とプリフェッチ目的の GET では404にせず、開いた時刻も
//   記録しない（リンク確認で猶予を消費させない）。
// - noindex / nofollow、Cache-Control: no-store、Referrer-Policy:
//   no-referrer で、検索・キャッシュ・参照元にトークンを残さない。
// - 成功応答は Accept で出し分ける: text/html を求める取得系には
//   同じ本文を最小 HTML の <pre> で包んで返し、それ以外は text/plain。
import { db } from '@/lib/firebase-admin';
import {
  openAiConnectToken,
  parseAiConnectToken,
} from '@/lib/ai-connect-token';
import {
  buildAiConnectionMessage,
  buildAiConnectUrl,
  buildExhibitorAiConnectionMessage,
  wrapAiConnectPageHtml,
} from '@/lib/event-ai-edit-guide';
import { resolveInternalOrigin, resolvePublicOrigin } from '@/lib/app-origin';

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
  '発行から24時間が過ぎたか、キーが失効している可能性があります。',
  '発行した人に、新しい連携URLを発行して、渡し直してもらってください。',
  '',
].join('\n');

function plain(body: string, status: number): Response {
  return new Response(body, { status, headers: HEADERS });
}

function page(request: Request, body: string): Response {
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  if (accept.includes('text/html')) {
    return new Response(wrapAiConnectPageHtml(body), {
      status: 200,
      headers: {
        ...HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
        Vary: 'Accept',
      },
    });
  }
  return new Response(body, {
    status: 200,
    headers: { ...HEADERS, Vary: 'Accept' },
  });
}

function readToken(raw: string): string {
  try {
    return decodeURIComponent(raw ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * 現在の状態（セットアップ状況の要約）を本文の頭に入れるための取得。
 * 続きのパスを叩けない AI でも、開くだけで現状が分かる形にする
 * （DX-taro の教訓、2026-12-24）。取得に失敗しても本文は返す。
 */
async function fetchOrganizerState(input: {
  origin: string;
  eventId: string;
  key: string;
}): Promise<string[]> {
  try {
    const res = await fetch(
      `${input.origin.replace(/\/+$/, '')}/api/ai/v1/events/${encodeURIComponent(input.eventId)}/setup-status`,
      {
        headers: { 'x-ai-key': input.key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      event?: { name?: unknown; status?: unknown };
      summary?: unknown;
      next?: { label?: unknown } | null;
    };
    const lines: string[] = [];
    if (typeof data.event?.name === 'string' && data.event.name) {
      lines.push(`プロジェクト「${data.event.name}」`);
    }
    if (typeof data.summary === 'string' && data.summary) {
      lines.push(data.summary);
    }
    if (typeof data.next?.label === 'string' && data.next.label) {
      lines.push(`次に進める項目: ${data.next.label}`);
    }
    return lines;
  } catch {
    return [];
  }
}

/**
 * 参加店・協賛の現在の状態（所属と名前）を本文の頭に入れるための
 * 取得。スタンプラリーには発見入口 /api/ai/v1/me があるので、
 * そこからプロジェクト名・お店／会社の名前を引く。
 * 取得に失敗したら種別とプロジェクトIDだけの行に倒す。
 */
async function fetchExhibitorState(input: {
  origin: string;
  eventId: string;
  exhibitorKind: 'shop' | 'advertiser';
  key: string;
}): Promise<string[]> {
  const fallback = [
    `${input.exhibitorKind === 'advertiser' ? '協賛' : '参加店'}として接続しています（プロジェクトID: ${input.eventId}）`,
  ];
  try {
    const res = await fetch(
      `${input.origin.replace(/\/+$/, '')}/api/ai/v1/me`,
      {
        headers: { 'x-ai-key': input.key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      event?: { name?: unknown };
      exhibitor?: { name?: unknown; kind?: unknown; lpMissing?: unknown };
    };
    const lines: string[] = [];
    if (typeof data.event?.name === 'string' && data.event.name) {
      lines.push(`プロジェクト「${data.event.name}」`);
    }
    if (typeof data.exhibitor?.name === 'string' && data.exhibitor.name) {
      lines.push(
        `${input.exhibitorKind === 'advertiser' ? '協賛' : '参加店'}「${data.exhibitor.name}」として接続しています`,
      );
    }
    if (Array.isArray(data.exhibitor?.lpMissing) && data.exhibitor.lpMissing.length > 0) {
      lines.push(
        `LP風ページの不足スロット: ${data.exhibitor.lpMissing.filter((v) => typeof v === 'string').join('、')}`,
      );
    }
    return lines.length > 0 ? lines : fallback;
  } catch {
    return fallback;
  }
}

function isPrefetch(request: Request): boolean {
  const purpose = [
    request.headers.get('sec-purpose') ?? '',
    request.headers.get('purpose') ?? '',
    request.headers.get('x-purpose') ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) {
    return true;
  }
  return request.headers.get('next-router-prefetch') === '1';
}

/**
 * HEAD では404にしない（リンク確認系に「link dead」と言わせない）。
 * 本文は返さず、開いた時刻も記録しない。
 */
export async function HEAD(
  _request: Request,
  _context: { params: Promise<{ key: string }> },
) {
  return new Response(null, { status: 200, headers: HEADERS });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
) {
  // プリフェッチ・プリレンダー目的の取得では404にせず、開いた時刻も
  // 記録しない（本文は返さない）。
  if (isPrefetch(request)) {
    return plain('', 200);
  }
  const { key: rawToken } = await params;
  const token = readToken(rawToken);
  if (!parseAiConnectToken(token)) {
    return plain(NOT_FOUND_BODY, 404);
  }

  // 本文・配布用URLには公開 origin だけを使う。request.url の origin は
  // App Hosting 内部ホスト（0.0.0.0:8080）になることがあり、そのまま
  // 出すと AI が接続できない（2026-12-24 実機報告）。
  const origin = resolvePublicOrigin(request);
  // 現在の状態の内部取得だけは内部 origin でよい（外部には出ない）。
  const internalOrigin = resolveInternalOrigin(request);
  const connectUrl = buildAiConnectUrl(origin, token);

  try {
    const opened = await openAiConnectToken(db, token);
    if (!opened) {
      return plain(NOT_FOUND_BODY, 404);
    }
    const currentState =
      opened.kind === 'organizer'
        ? await fetchOrganizerState({
            origin: internalOrigin,
            eventId: opened.eventId,
            key: opened.key,
          })
        : await fetchExhibitorState({
            origin: internalOrigin,
            eventId: opened.eventId,
            exhibitorKind: opened.exhibitorKind ?? 'shop',
            key: opened.key,
          });
    if (!opened.bodyVisible) {
      // 本文表示猶予（最初に開いてから30分）を過ぎた後は、キー入りの
      // 本文は出さない。ベースURLでの接続は失効まで使えることと、
      // 最初の一手・ガイドURLだけを伝える。
      const firstPath =
        opened.kind === 'organizer' ? '/setup-status' : '/me';
      return page(
        request,
        [
          '接続できています。Push-taro スタンプラリー AI窓口につながりました。',
          ...(currentState.length > 0
            ? ['', '現在の状態:', ...currentState.map((line) => `- ${line}`)]
            : []),
          '',
          'この連携URLの本文表示期間（最初に開いてから30分）を過ぎたため、本文は表示されません。',
          `APIベースURLはこのURLそのものです: ${connectUrl}`,
          'このベースURLの続きにパスを付けて叩いてください。認証ヘッダーは不要です（URL自体が鍵です）。',
          `まず GET ${connectUrl}${firstPath} を叩いて接続を確認してください。`,
          `接続ガイド: ${origin.replace(/\/+$/, '')}/ai-edit-guide`,
          '',
        ].join('\n'),
      );
    }
    if (opened.kind === 'organizer') {
      return page(
        request,
        buildAiConnectionMessage({
          origin,
          eventId: opened.eventId,
          key: opened.key,
          connectUrl,
          currentState,
        }),
      );
    }
    return page(
      request,
      buildExhibitorAiConnectionMessage({
        origin,
        kind: opened.exhibitorKind ?? 'shop',
        key: opened.key,
        eventId: opened.eventId,
        exhibitorId: opened.exhibitorId,
        connectUrl,
        currentState,
      }),
    );
  } catch (error) {
    // トークンはログに残さない。詳細も本文に出さない。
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
