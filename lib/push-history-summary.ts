// lib/push-history-summary.ts
// ダッシュボードに出す配信履歴の要約（純粋関数）。
// 配信そのものの記録は campaigns（lib/event-push.ts）が正で、
// ここでは表示用に送信済み・失敗だけを新しい順に畳む。

export interface PushHistoryCampaign {
  id: string;
  title: string;
  body: string;
  status: string;
  sentAt: string | null;
  sentCount: number | null;
  error: string | null;
  createdAt?: string;
}

export interface PushHistorySummary {
  /** 送信済みの配信件数 */
  sentCampaigns: number;
  /** 失敗した配信件数 */
  failedCampaigns: number;
  /** 送信済み配信の送信数合計（課金の根拠の積み上げ） */
  totalSentCount: number;
  /** 直近の送信済み・失敗（新しい順、上限件数まで） */
  recent: PushHistoryCampaign[];
}

export const PUSH_HISTORY_RECENT_LIMIT = 5;

export function summarizePushHistory(
  campaigns: PushHistoryCampaign[],
  limit: number = PUSH_HISTORY_RECENT_LIMIT,
): PushHistorySummary {
  const finished = campaigns.filter(
    (campaign) => campaign.status === 'sent' || campaign.status === 'failed',
  );
  const sent = finished.filter((campaign) => campaign.status === 'sent');
  const recent = [...finished]
    .sort((a, b) =>
      (b.sentAt ?? b.createdAt ?? '').localeCompare(a.sentAt ?? a.createdAt ?? ''),
    )
    .slice(0, Math.max(0, limit));
  return {
    sentCampaigns: sent.length,
    failedCampaigns: finished.length - sent.length,
    totalSentCount: sent.reduce(
      (sum, campaign) => sum + (campaign.sentCount ?? 0),
      0,
    ),
    recent,
  };
}
