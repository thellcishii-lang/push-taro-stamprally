// lib/visitor-session.ts
// 参加者（端末認証＝匿名認証）セッションを「安全に」用意する共通処理。
//
// 背景: Firebase Auth（Web）はオリジンに1つだけセッションを持ち、
// その保存先（IndexedDB）は同一オリジンの全タブで共有される。
// このアプリではその1枠を、参加店セッション・
// 主催者ログイン・参加者の匿名認証が共用している。signInAnonymously は
// 常に新しい匿名アカウントを作って現在のセッションに据えるため、
// 既存セッションの復元を待たずに呼ぶと、参加店セッションを別タブから
// でも上書きして壊してしまう。
//
// そのため、匿名サインインの入口はこの関数に一本化する:
// 1. authStateReady() で保存済みセッションの復元完了を待つ。
// 2. 既存セッション（参加店・主催者・参加者のどれでも）があれば、
//    それをそのまま返す。匿名サインインで上書きすることは絶対にしない。
// 3. セッションが無い場合だけ匿名サインインする。
// 戻り値が null のときはサインイン自体に失敗した場合（呼び出し側は
// 従来どおりエラー表示に倒す）。
import { signInAnonymously, type Auth, type User } from 'firebase/auth';

export async function ensureVisitorUser(auth: Auth): Promise<User | null> {
  try {
    // 保存済みセッションの復元が終わるまで待つ。これを待たずに
    // currentUser を見ると、復元途中の一時的な null を「未ログイン」と
    // 誤認して既存セッションを潰してしまう。
    await auth.authStateReady();
  } catch {
    // 復元待ちで例外が出ても、currentUser の確認自体は続ける
  }
  if (auth.currentUser) return auth.currentUser;
  try {
    const credential = await signInAnonymously(auth);
    return credential.user;
  } catch {
    return auth.currentUser ?? null;
  }
}
