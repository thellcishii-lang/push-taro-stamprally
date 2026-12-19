import { describe, expect, it } from 'vitest';
import { parseMemberFriendQrCode } from './member-friend-qr';

const code = 'Abc_123-XYZ_45678901234567890';

describe('parseMemberFriendQrCode', () => {
  it('コード単体を受け付ける', () => {
    expect(parseMemberFriendQrCode(`  ${code}  `, 'event-1')).toBe(code);
  });

  it('友達 QR の URL からコードを取り出す', () => {
    expect(
      parseMemberFriendQrCode(
        `https://push-taro.example/e/event-1/chat/friend?code=${encodeURIComponent(code)}`,
        'event-1',
      ),
    ).toBe(code);
    expect(
      parseMemberFriendQrCode(
        `/e/event-1/chat/friend?code=${encodeURIComponent(code)}`,
        'event-1',
      ),
    ).toBe(code);
  });

  it('別のラリーの友達 QR は受け付けない', () => {
    expect(
      parseMemberFriendQrCode(
        `https://push-taro.example/e/event-2/chat/friend?code=${code}`,
        'event-1',
      ),
    ).toBeNull();
  });

  it('友達 QR でない文字列や短すぎるコードは受け付けない', () => {
    expect(parseMemberFriendQrCode('https://example.com/', 'event-1')).toBeNull();
    expect(
      parseMemberFriendQrCode(
        'https://push-taro.example/e/event-1/chat/friend?code=short',
        'event-1',
      ),
    ).toBeNull();
    expect(parseMemberFriendQrCode('not a friend qr', 'event-1')).toBeNull();
    expect(parseMemberFriendQrCode(null, 'event-1')).toBeNull();
  });
});
