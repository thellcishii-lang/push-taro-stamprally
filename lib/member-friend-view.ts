// lib/member-friend-view.ts
// 友達関係を API 応答用の「相手が見える形」に組み立てる（サーバー側）。
// 相手の名前・アイコンはポータルプロフィールが正で、無ければ
// 申請・接続時に控えた値を使う。
import { getPortalProfile } from './portal';
import {
  otherFriendMemberId,
  type MemberFriendship,
} from './member-friends';

export interface MemberFriendView {
  otherMemberId: string;
  otherName: string;
  otherIconUrl: string | null;
  status: 'pending' | 'accepted';
  /** pending のとき、自分から送った申請か。 */
  outgoing: boolean;
  threadId: string | null;
  updatedAt: string;
}

/** 自分が当事者でない関係は null（呼び出し側で除外する）。 */
export async function buildMemberFriendView(
  friendship: MemberFriendship,
  myMemberId: string,
  threadIdByOtherMemberId?: ReadonlyMap<string, string>,
): Promise<MemberFriendView | null> {
  const other = otherFriendMemberId(friendship, myMemberId);
  if (!other) return null;
  const profile = await getPortalProfile(other);
  return {
    otherMemberId: other,
    otherName: profile?.name || friendship.names[other] || '',
    otherIconUrl:
      profile?.iconUrl || friendship.iconUrls[other] || null,
    status: friendship.status,
    outgoing: friendship.requestedBy === myMemberId,
    threadId:
      friendship.status === 'accepted'
        ? (threadIdByOtherMemberId?.get(other) ?? friendship.id)
        : null,
    updatedAt: friendship.updatedAt,
  };
}
