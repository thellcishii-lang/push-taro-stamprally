// lib/member-chat-view.ts
// 参加者同士チャットのスレッドを、API 応答用の「相手が見える形」に
// 組み立てる（サーバー側）。相手の名前・アイコンはポータルプロフィール
// （portalProfiles）が正で、無ければスレッドに控えた名前を使う。
import { getPortalProfile } from './portal';
import {
  memberThreadUnread,
  otherMemberId,
  type MemberChatThread,
} from './member-chat';

export interface MemberChatThreadView {
  id: string;
  /** 相手の identityKey。 */
  otherMemberId: string;
  /** 相手の表示名（ポータルプロフィール優先）。未設定は空文字。 */
  otherName: string;
  /** 相手のアイコン画像 URL（ポータルプロフィール）。未設定は null。 */
  otherIconUrl: string | null;
  lastMessageText: string;
  lastSenderMemberId: string;
  lastMessageAt: string;
  /** 自分の未読数。 */
  unread: number;
  sharedEventIds: string[];
}

/** 自分が当事者でないスレッドは null（呼び出し側で 404 に倒す）。 */
export async function buildMemberChatThreadView(
  thread: MemberChatThread,
  myIdentityKey: string,
): Promise<MemberChatThreadView | null> {
  const other = otherMemberId(thread, myIdentityKey);
  if (!other) return null;
  const profile = await getPortalProfile(other);
  return {
    id: thread.id,
    otherMemberId: other,
    otherName: profile?.name || thread.names[other] || '',
    otherIconUrl: profile?.iconUrl ? profile.iconUrl : null,
    lastMessageText: thread.lastMessageText,
    lastSenderMemberId: thread.lastSenderMemberId,
    lastMessageAt: thread.lastMessageAt,
    unread: memberThreadUnread(thread, myIdentityKey),
    sharedEventIds: thread.sharedEventIds,
  };
}
