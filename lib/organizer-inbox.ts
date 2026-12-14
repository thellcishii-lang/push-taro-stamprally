// lib/organizer-inbox.ts
// 主催者のチャット受信箱（左カラムの一覧）の行モデルを作る純粋関数。
//
// スレッドのデータ自体は最初から「相手ペア単位＝個人別」で、
// chatThreads/{threadId} が memberId（端末認証）または exhibitorId で
// 一人を指す（lib/event-chat-store.ts の findOpenThread が完全一致で
// 引くので、別人の履歴が混ざることはない）。
// 一方で参加者の表示名は任意入力のため、未入力だと従来の画面では
// 全員が「参加者」という同じ汎用表示になり、個人別に見えなかった。
// ここでは未入力の参加者に memberId 末尾の識別子を付け、行ごとに
// 誰とのトークか分かる形に整える（名前・電話番号などの個人情報は
// 集めない設計のまま、端末認証 ID の末尾だけを使う）。

/** 受信箱 API が返すスレッド1件分の形（このモジュールの入力）。 */
export interface OrganizerInboxThread {
  id: string;
  pairType: string;
  memberId: string | null;
  memberName: string;
  exhibitorId: string | null;
  exhibitorName: string | null;
  status: string;
  lastMessageText: string;
  lastMessageAt: string;
  unread: number;
}

/** 一覧の1行分（画面はこの形だけを見て描く）。 */
export interface OrganizerInboxRow {
  id: string;
  pairType: string;
  /** 行の見出し。参加者は表示名、未入力なら「参加者 #末尾4桁」。 */
  title: string;
  /** 相手の種別（'visitor' | 'shop' | 'visitor-shop'）。 */
  kind: 'visitor' | 'shop' | 'visitor-shop';
  /** 最新発言のプレビュー（1行）。 */
  preview: string;
  /** 最新発言時刻（ISO文字列）。無ければ空文字。 */
  lastMessageAt: string;
  unread: number;
  closed: boolean;
}

export interface OrganizerInboxLabels {
  /** 参加者の汎用表示（例:「参加者」）。 */
  visitor: string;
  /** 参加店の汎用表示（例:「参加店」）。 */
  shop: string;
}

/**
 * memberId の末尾の識別子（英数字の末尾4文字・大文字）。
 * 表示名未入力の参加者同士を見分けるためだけに使う。
 */
export function memberIdSuffix(memberId: string | null): string {
  if (!memberId) return '';
  return memberId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
}

/** スレッド1件の見出し（個人が分かる表示名）を返す。 */
export function organizerThreadTitle(
  thread: Pick<
    OrganizerInboxThread,
    'pairType' | 'memberId' | 'memberName' | 'exhibitorName'
  >,
  labels: OrganizerInboxLabels,
): string {
  if (thread.pairType === 'exhibitor-organizer') {
    return thread.exhibitorName || labels.shop;
  }
  if (thread.pairType === 'member-exhibitor') {
    const visitor = thread.memberName || labels.visitor;
    return `${visitor} → ${thread.exhibitorName ?? ''}`;
  }
  if (thread.memberName) return thread.memberName;
  const suffix = memberIdSuffix(thread.memberId);
  return suffix ? `${labels.visitor} #${suffix}` : labels.visitor;
}

function rowKind(pairType: string): OrganizerInboxRow['kind'] {
  if (pairType === 'exhibitor-organizer') return 'shop';
  if (pairType === 'member-exhibitor') return 'visitor-shop';
  return 'visitor';
}

/**
 * 受信箱の行一覧を作る（純粋関数）。
 * 並びは LINE と同じ「新しい発言が上」。時刻が無い行は後ろに、
 * 同点の行同士は入力順を保つ（安定ソート）。入力配列は変更しない。
 */
export function buildOrganizerInboxRows(
  threads: OrganizerInboxThread[],
  labels: OrganizerInboxLabels,
): OrganizerInboxRow[] {
  return threads
    .map((thread, index) => ({ thread, index }))
    .sort((a, b) => {
      const aTime = a.thread.lastMessageAt || '';
      const bTime = b.thread.lastMessageAt || '';
      if (aTime && bTime && aTime !== bTime) {
        return bTime.localeCompare(aTime);
      }
      if (aTime && !bTime) return -1;
      if (!aTime && bTime) return 1;
      return a.index - b.index;
    })
    .map(({ thread }) => ({
      id: thread.id,
      pairType: thread.pairType,
      title: organizerThreadTitle(thread, labels),
      kind: rowKind(thread.pairType),
      preview: thread.lastMessageText,
      lastMessageAt: thread.lastMessageAt,
      unread: thread.unread,
      closed: thread.status === 'closed',
    }));
}
