// lib/chat-hub.ts
// チャットのトーク一覧（ハブ）の行モデルと並び替え・時刻表示の
// 純粋関数。参加者側・参加店側の両ハブが同じ規則で並ぶように、
// 画面から切り離してここに置く（2026-12-05 石井さん指示）。
//
// 並び規則（LINE と同じ「新着が上」）:
// - 各行の最新活動時刻（新しい発言・新しい投稿）が新しい順に上へ。
// - 活動が無い行は、活動のある行より下に、既定の順序のまま並ぶ。
// - 時刻が同点の行同士も既定の順序を保つ（安定ソート）。

/** ハブの行の種類。 */
export type HubRowKind =
  | 'organizer'
  | 'shop-inquiry'
  | 'shop-open'
  | 'open'
  | 'customer';

export interface HubRow {
  /** 行を一意に指すキー（React の key と既定順の識別に使う）。 */
  key: string;
  kind: HubRowKind;
  /** 相手の名前（主催者／店舗名／お客さま名／投稿／SNS投稿 など）。 */
  name: string;
  /** 名前の下に出す「ひとこと」（主催者・参加店が設定した1行）。 */
  comment: string;
  /** 左端のアイコン（絵文字1つ）。 */
  icon: string;
  /** 最新の発言・投稿のプレビュー（1行）。 */
  preview: string;
  /** 最新活動時刻（ISO文字列）。活動が無ければ null。 */
  lastActivityAt: string | null;
  /** 未読数（0ならバッジを出さない）。 */
  unread: number;
  /** 既定の順序（小さいほど上）。活動なし行と同点時の並びに使う。 */
  defaultOrder: number;
}

/**
 * チャットのアイコン文字列が画像 URL かどうか。
 * アイコンは「絵文字1つ」か「画像 URL（https）」のどちらかで、
 * 画像 URL のときは表示側が丸い画像として描く。
 */
export function isChatIconImageUrl(icon: string): boolean {
  return icon.startsWith('https://');
}

/** アイコン画像 URL が設定されていればそれを、無ければ既定の絵文字を返す。 */
export function chatIconOrDefault(
  iconUrl: string | null | undefined,
  fallback: string,
): string {
  return iconUrl ? iconUrl : fallback;
}

/**
 * トーク一覧の並び替え（純粋関数）。
 * 活動のある行を最新順に、活動の無い行をその後ろに既定順で並べる。
 * 入力配列は変更しない。
 */
export function sortHubRows(rows: HubRow[]): HubRow[] {
  // パースできない日時は「活動なし」として扱う
  const activityTime = (row: HubRow): string => {
    const value = row.lastActivityAt ?? '';
    if (!value) return '';
    return Number.isNaN(new Date(value).getTime()) ? '' : value;
  };
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const aTime = activityTime(a.row);
      const bTime = activityTime(b.row);
      if (aTime && bTime && aTime !== bTime) {
        return bTime.localeCompare(aTime);
      }
      if (aTime && !bTime) return -1;
      if (!aTime && bTime) return 1;
      if (a.row.defaultOrder !== b.row.defaultOrder) {
        return a.row.defaultOrder - b.row.defaultOrder;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.row);
}

/** チャットの子画面への入口がどちらのハブか。 */
export type ChatOrigin = 'visitor' | 'exhibitor';

/** 参加者側のトーク一覧（ハブ）のパス。 */
export function visitorChatHubHref(eventId: string): string {
  return `/e/${eventId}/chat`;
}

/** 参加店側のトーク一覧（ハブ）のパス。 */
export function exhibitorChatHubHref(eventId: string): string {
  return `/e/${eventId}/shop/chat`;
}

/**
 * ハブから子画面（会話・ルーム・友達）へのリンクに付ける入口
 * パラメータ（純粋関数）。参加店ハブから入る場合は ?from=exhibitor
 * を付け、子画面の「チャットに戻る」が来た側のハブへ戻れるように
 * する（初詣の投稿画面の戻り先と同じ作法）。参加者ハブからは
 * パラメータ無し。
 */
export function withChatOrigin(href: string, origin: ChatOrigin): string {
  if (origin !== 'exhibitor') return href;
  return href.includes('?') ? `${href}&from=exhibitor` : `${href}?from=exhibitor`;
}

/**
 * チャットの子画面の「チャットに戻る」の戻り先（純粋関数）。
 * 入口パラメータ ?from=exhibitor のときだけ参加店ハブへ戻し、
 * それ以外（参加者から・入口不明）は参加者ハブを既定にする。
 */
export function resolveChatBackHref(
  eventId: string,
  from: string | null | undefined,
): string {
  return from === 'exhibitor'
    ? exhibitorChatHubHref(eventId)
    : visitorChatHubHref(eventId);
}

/**
 * 行の右端に出す時刻表示（LINE 式）。
 * 今日は「HH:mm」、昨日は各言語の「昨日」、それ以前は「M/D」。
 * パースできない文字列は空文字を返す。
 */
export function formatHubTime(
  iso: string | null,
  now: Date,
  yesterdayLabel: string,
): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round(
    (startOfDay(now) - startOfDay(date)) / 86_400_000,
  );
  if (dayDiff <= 0) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  if (dayDiff === 1) return yesterdayLabel;
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
