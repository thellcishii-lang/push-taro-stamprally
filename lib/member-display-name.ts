// lib/member-display-name.ts
// 参加者の表示名の正本と反映。
//
// 名前の正はポータルプロフィール（portalProfiles）。チャットの
// 名前入力（オープンチャット・スレッド作成・友達追加）で名前が
// 変わったら、正本と控え（友達関係・スレッド・チャットプロフィール）
// へ書き戻し、表示側は正本を優先して解決する。これにより、どこで
// 名前を変えても友達一覧・トーク一覧・発言の名前へ反映される。
//
// スタンプラリーの本人キーは2系統ある:
// - プロジェクト側のキー（memberId。SMS 契約では電話番号ハッシュ）
// - 端末認証のキー（deviceMemberId。ポータル・友達・参加者同士
//   チャットはこちら）
// ポータルプロフィールと友達・スレッドの控えは端末キー側、
// チャットプロフィールはプロジェクト側キーで持つため、書き戻しは
// 両キーを受けてそれぞれの置き場所へ届ける。端末認証の契約では
// 両キーは同じ値になる。
import { getChatProfileNames, setChatProfileName } from './event-chat-store';
import { refreshMemberNameSnapshots } from './member-friend-store';
import { refreshMemberThreadNames } from './member-chat-store';
import { getPortalProfileNames, setPortalProfileName } from './portal';

/**
 * 名前入力を受けたときに、正本と控えへ名前を反映する。
 * 失敗しても投稿自体は止めない（呼び出し側で握る想定ではなく、
 * ここで握って続行する）。
 */
export async function recordMemberDisplayName(input: {
  eventId?: string;
  /** プロジェクト側の本人キー（チャットプロフィールのキー）。 */
  memberId: string;
  /** 端末認証の本人キー（ポータル・友達・スレッドのキー）。無ければ memberId と同じ扱い。 */
  deviceMemberId?: string;
  name: string;
}): Promise<void> {
  const name = input.name.trim();
  if (!name) return;
  const deviceMemberId = input.deviceMemberId || input.memberId;
  try {
    await Promise.all([
      setPortalProfileName(deviceMemberId, name),
      input.eventId
        ? setChatProfileName(input.eventId, input.memberId, name)
        : Promise.resolve(),
      refreshMemberNameSnapshots(deviceMemberId, name),
      refreshMemberThreadNames(deviceMemberId, name),
    ]);
  } catch {
    // 名前の反映に失敗しても投稿は続行する（控えは次回に寄る）
  }
}

/**
 * 表示用の名前解決。ポータルプロフィールが正で、無ければ
 * プロジェクトのチャットプロフィール名、それも無ければ呼び出し側の
 * 控え（投稿時点の名前）へ倒す。
 */
export async function resolveMemberDisplayNames(
  eventId: string,
  memberIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(memberIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const [portalNames, chatNames] = await Promise.all([
    getPortalProfileNames(unique),
    getChatProfileNames(eventId, unique),
  ]);
  const result = new Map<string, string>();
  for (const memberId of unique) {
    const name = portalNames.get(memberId) || chatNames.get(memberId);
    if (name) result.set(memberId, name);
  }
  return result;
}
