// lib/exhibitor-session-uid.ts
// 参加店セッション（カスタムトークン）の合成 uid の組み立てと分解。
// サーバー（lib/exhibitor-access.ts が発行し、lib/event-auth.ts が検証する）と
// クライアント画面（消込・お店ページ）が同じ形式を共有するための、
// 依存を持たない純粋関数置き場。
//
// Firebase Auth のセッションはオリジンに1つだけなので、別プロジェクトの
// 参加店セッションが残っていると、このプロジェクトの画面でも「ログイン中」に
// 見えてしまう。画面側はこの分解でセッションの所属プロジェクトを判定し、
// 自プロジェクトのものでなければ exhibitor-me を引かずにログイン画面を出す。

/**
 * 参加店セッション（カスタムトークン）の合成 uid。
 * そのプロジェクト配下だけを指す一時的な ID で、Auth のアカウントではない。
 */
export function exhibitorSessionUid(eventId: string, exhibitorId: string): string {
  return `exhibitor:${eventId}:${exhibitorId}`;
}

/** 合成 uid を分解する。参加店セッションの uid でなければ null。 */
export function parseExhibitorSessionUid(
  uid: string | null | undefined,
): { eventId: string; exhibitorId: string } | null {
  if (!uid) return null;
  const prefix = 'exhibitor:';
  if (!uid.startsWith(prefix)) return null;
  const rest = uid.slice(prefix.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return null;
  const eventId = rest.slice(0, sep);
  const exhibitorId = rest.slice(sep + 1);
  if (!eventId || !exhibitorId) return null;
  return { eventId, exhibitorId };
}

/**
 * セッションの所属判定。
 * - 'own': このプロジェクトの参加店セッション
 * - 'foreign': 別プロジェクトの参加店セッション
 * - 'none': 参加店セッションではない（主催者・匿名など）
 */
export function exhibitorSessionScope(
  uid: string | null | undefined,
  eventId: string,
): 'own' | 'foreign' | 'none' {
  const parsed = parseExhibitorSessionUid(uid);
  if (!parsed) return 'none';
  return parsed.eventId === eventId ? 'own' : 'foreign';
}
