// lib/member-alias.ts
/**
 * 端末キー → 本人キー（memberId）の別名付け（サーバー専用）。
 *
 * memberId は端末 uid のハッシュで決まるため、同じ人でも開く場所が
 * 変わると（例: ホーム画面のアプリとブラウザのタブ）別の memberId に
 * なってしまう。共通ポータルの引き継ぎ（lib/portal-handoff.ts）で
 * 本人だと確認できた端末キーは、ここで本人の memberId へ結び付け、
 * 以後は同じ登録として扱う。
 *
 * データ: memberUidAliases/{端末キー} … { memberId, source, createdAt, updatedAt }
 * クライアント直アクセスは Firestore ルールで禁止（Admin SDK のみ）。
 */
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase-admin';

export const MEMBER_ALIAS_COLLECTION = 'memberUidAliases';

function aliasRef(baseMemberId: string) {
  return db.collection(MEMBER_ALIAS_COLLECTION).doc(baseMemberId);
}

/** 端末キーに別名が付いていれば本人の memberId を返す（無ければ null） */
export async function getMemberAlias(
  baseMemberId: string,
): Promise<string | null> {
  const snap = await aliasRef(baseMemberId).get();
  if (!snap.exists) return null;
  const memberId = (snap.data() ?? {}).memberId;
  return typeof memberId === 'string' && memberId ? memberId : null;
}

/** 端末キーを本人の memberId へ結び付ける */
export async function setMemberAlias(
  baseMemberId: string,
  memberId: string,
  source: string,
): Promise<void> {
  if (baseMemberId === memberId) return;
  await aliasRef(baseMemberId).set(
    {
      memberId,
      source,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

/**
 * 引き継ぎ（端末移動）で memberId が変わったとき、旧 memberId を指す
 * 別名を新 memberId へ付け替える。付け替えに失敗しても引き継ぎ自体は
 * 成立させるため、例外は投げず件数を返す。
 */
export async function repointMemberAliases(
  fromMemberId: string,
  toMemberId: string,
): Promise<number> {
  if (fromMemberId === toMemberId) return 0;
  try {
    const snap = await db
      .collection(MEMBER_ALIAS_COLLECTION)
      .where('memberId', '==', fromMemberId)
      .get();
    let count = 0;
    for (const doc of snap.docs) {
      await doc.ref.update({
        memberId: toMemberId,
        updatedAt: FieldValue.serverTimestamp(),
      });
      count += 1;
    }
    return count;
  } catch (error) {
    console.warn('[member-alias] 別名の付け替えに失敗:', error);
    return 0;
  }
}
