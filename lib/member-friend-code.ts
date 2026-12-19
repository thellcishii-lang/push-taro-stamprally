// lib/member-friend-code.ts
// 友達 QR コードの形の判定（クライアントからも使うため、
// サーバー専用モジュールを引かない単独ファイルに置く）。

/** QR コードとして受け付ける形か。 */
export function isMemberFriendCode(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(value)
  );
}
