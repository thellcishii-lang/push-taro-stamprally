// app/api/member-friends/blocks/[otherMemberId]/route.test.ts
// ブロック解除: 自分がブロックしている相手だけ解除できる。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const mocks = vi.hoisted(() => ({
  requireFriendMember: vi.fn(),
  unblockMemberFriend: vi.fn(),
}));

vi.mock('@/lib/member-friend-api', () => ({
  requireFriendMember: mocks.requireFriendMember,
}));
vi.mock('@/lib/member-friend-store', () => ({
  unblockMemberFriend: mocks.unblockMemberFriend,
}));

import { DELETE } from './route';

function deleteRequest() {
  return new Request(
    `http://localhost/api/member-friends/blocks/${B}`,
    { method: 'DELETE' },
  );
}

const params = { params: Promise.resolve({ otherMemberId: B }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireFriendMember.mockResolvedValue({ memberId: A });
  mocks.unblockMemberFriend.mockResolvedValue(true);
});

describe('DELETE /api/member-friends/blocks/[otherMemberId]', () => {
  it('自分のブロックを解除できる', async () => {
    const response = await DELETE(deleteRequest(), params);
    expect(response.status).toBe(200);
    expect(mocks.unblockMemberFriend).toHaveBeenCalledWith(A, B);
  });

  it('ブロックしていない相手は 404', async () => {
    mocks.unblockMemberFriend.mockResolvedValue(false);
    const response = await DELETE(deleteRequest(), params);
    expect(response.status).toBe(404);
  });

  it('自分自身の ID は 404', async () => {
    const response = await DELETE(deleteRequest(), {
      params: Promise.resolve({ otherMemberId: A }),
    });
    expect(response.status).toBe(404);
    expect(mocks.unblockMemberFriend).not.toHaveBeenCalled();
  });
});
