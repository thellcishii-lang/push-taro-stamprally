// lib/portal-entry.ts
/**
 * 共通ポータルのタイルから開かれた入口の判定（クライアント側の
 * 純粋ロジック）。
 *
 * ポータルのタイルリンクには `?from=portal&portal_handoff=<署名付き
 * トークン>` が付く。トークンは URL から消して保持し、本人の
 * 結び付け（POST /api/portal/handoff）が終わるまで登録状態の確認を
 * 待つために使う。「ポータルから来た」印はセッション中保持され、
 * 「マイポータルに戻る」導線と通知案内の出し分けに使う。
 */
export interface PortalEntry {
  /** ポータル由来で開かれたか（from=portal またはトークンあり）。 */
  fromPortal: boolean;
  /** 引き継ぎトークン（無ければ null）。 */
  token: string | null;
}

export function parsePortalEntry(search: string): PortalEntry {
  const params = new URLSearchParams(search);
  const token = params.get('portal_handoff');
  return {
    fromPortal: params.get('from') === 'portal' || Boolean(token),
    token: token || null,
  };
}

/** トークンと from を URL から取り除いた後のクエリ文字列を返す。 */
export function stripPortalEntryParams(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('portal_handoff');
  params.delete('from');
  const query = params.toString();
  return query ? `?${query}` : '';
}
