// lib/event-chat.test.ts
// チャットの純粋関数: 本文・表示名の検証、保存値の防御的変換、
// 投稿レート制限の判定、参加店チャットの利用可否、チャット設定の
// 正規化（有料は金額必須）と表示可否の判定。
import { describe, expect, it } from 'vitest';
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_POST_RATE_LIMIT_PER_MINUTE,
  MAX_CHAT_MESSAGE_LENGTH,
  buildChatPushMessage,
  chatImageStoragePath,
  chatPushPreview,
  exhibitorChatUrl,
  friendChatThreadUrl,
  memberChatThreadUrl,
  mergePushTokens,
  emptyChatRateState,
  evaluateChatPostQuota,
  normalizeChatIconUrl,
  normalizeChatMessageInput,
  normalizeChatMessageText,
  normalizeChatName,
  parseChatIconUrl,
  parseChatMessage,
  parseChatThread,
  openChatRoomUrl,
  organizerChatUrl,
  parseOpenChatMessage,
  parsePushTokens,
  readChatRateState,
  shopChatAvailable,
  shopOpenChatAvailable,
  validateChatImage,
} from './event-chat';
import {
  MAX_ORGANIZER_COMMENT_LENGTH,
  appChatVisible,
  emptySiteChatSettings,
  normalizeOrganizerComment,
  normalizeSiteChatSettings,
  parseSiteChatSettings,
  siteChatVisible,
  type SiteChatSettings,
} from './event-site';

function chatWith(partial: Partial<SiteChatSettings>): SiteChatSettings {
  return { ...emptySiteChatSettings(), ...partial };
}

describe('normalizeChatMessageText', () => {
  it('前後の空白を除いて返す', () => {
    expect(normalizeChatMessageText('  こんにちは  ')).toBe('こんにちは');
  });

  it('空・非文字列はエラー', () => {
    expect(() => normalizeChatMessageText('')).toThrow();
    expect(() => normalizeChatMessageText('   ')).toThrow();
    expect(() => normalizeChatMessageText(123)).toThrow();
    expect(() => normalizeChatMessageText(undefined)).toThrow();
  });

  it('上限（1000文字）を超えるとエラー', () => {
    expect(
      normalizeChatMessageText('あ'.repeat(MAX_CHAT_MESSAGE_LENGTH)),
    ).toHaveLength(MAX_CHAT_MESSAGE_LENGTH);
    expect(() =>
      normalizeChatMessageText('あ'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1)),
    ).toThrow();
  });
});

describe('normalizeChatName', () => {
  it('未指定は空文字、文字列は整形して返す', () => {
    expect(normalizeChatName(undefined)).toBe('');
    expect(normalizeChatName(null)).toBe('');
    expect(normalizeChatName(' たろう ')).toBe('たろう');
  });

  it('21文字以上と非文字列はエラー', () => {
    expect(() => normalizeChatName('あ'.repeat(21))).toThrow();
    expect(() => normalizeChatName(5)).toThrow();
  });
});

describe('parseChatThread / parseChatMessage / parseOpenChatMessage', () => {
  it('スレッドを往復変換できる', () => {
    const thread = parseChatThread('t1', {
      pairType: 'member-exhibitor',
      memberId: 'm1',
      memberName: 'たろう',
      exhibitorId: 'shop-1',
      status: 'open',
      lastMessageText: 'ありがとうございます',
      lastSender: 'exhibitor',
      lastMessageAt: '2026-12-31T10:00:00.000Z',
      unreadForMember: 2,
      unreadForOrganizer: 0,
      unreadForExhibitor: 1,
      createdAt: '2026-12-31T09:00:00.000Z',
      updatedAt: '2026-12-31T10:00:00.000Z',
    });
    expect(thread).toMatchObject({
      id: 't1',
      pairType: 'member-exhibitor',
      memberId: 'm1',
      exhibitorId: 'shop-1',
      unreadForMember: 2,
      unreadForExhibitor: 1,
    });
  });

  it('壊れた値は既定に倒し、不正なペア種別は null', () => {
    expect(parseChatThread('t1', { pairType: 'unknown' })).toBeNull();
    expect(parseChatThread('t1', null)).toBeNull();
    const thread = parseChatThread('t1', {
      pairType: 'exhibitor-organizer',
      status: 'weird',
      unreadForOrganizer: -3,
    });
    expect(thread?.status).toBe('open');
    expect(thread?.unreadForOrganizer).toBe(0);
    expect(thread?.memberId).toBeNull();
  });

  it('発言の変換（送信者は ai を含む4種のみ）', () => {
    expect(
      parseChatMessage('m1', {
        sender: 'ai',
        text: '回答です',
        createdAt: '2026-12-31T10:00:00.000Z',
      }),
    ).toMatchObject({ sender: 'ai', text: '回答です' });
    expect(
      parseChatMessage('m1', { sender: 'stranger', text: 'x' }),
    ).toBeNull();
    expect(parseChatMessage('m1', { sender: 'member', text: '' })).toBeNull();
  });

  it('オープンチャットの発言の変換（hidden は明示 true のみ）', () => {
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        name: 'はなこ',
        text: 'あけましておめでとう',
        hidden: true,
        createdAt: '2027-01-01T00:00:00.000Z',
      }),
    ).toMatchObject({ roomId: 'site', hidden: true });
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: 'x',
        hidden: 'yes',
      })?.hidden,
    ).toBe(false);
  });
});

describe('チャットアイコン画像 URL（normalizeChatIconUrl / parseChatIconUrl）', () => {
  it('保存時: 未指定・空は null、https の URL はそのまま返す', () => {
    expect(normalizeChatIconUrl(undefined)).toBeNull();
    expect(normalizeChatIconUrl(null)).toBeNull();
    expect(normalizeChatIconUrl('')).toBeNull();
    expect(normalizeChatIconUrl('  ')).toBeNull();
    expect(
      normalizeChatIconUrl(' https://example.com/icon.jpg '),
    ).toBe('https://example.com/icon.jpg');
  });

  it('保存時: https でない URL や文字列でない値はエラー', () => {
    expect(() => normalizeChatIconUrl('http://example.com/icon.jpg')).toThrow();
    expect(() => normalizeChatIconUrl(42)).toThrow();
    expect(() =>
      normalizeChatIconUrl(`https://example.com/${'a'.repeat(2048)}`),
    ).toThrow();
  });

  it('読み取り: 壊れた値は null に倒す', () => {
    expect(parseChatIconUrl('https://example.com/icon.jpg')).toBe(
      'https://example.com/icon.jpg',
    );
    expect(parseChatIconUrl('http://example.com/icon.jpg')).toBeNull();
    expect(parseChatIconUrl('')).toBeNull();
    expect(parseChatIconUrl(null)).toBeNull();
    expect(parseChatIconUrl(42)).toBeNull();
  });

  it('オープンチャットの発言に投稿者アイコンが載る（未設定は null）', () => {
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        name: 'はなこ',
        posterIconUrl: 'https://example.com/icon.jpg',
        text: 'こんにちは',
      })?.posterIconUrl,
    ).toBe('https://example.com/icon.jpg');
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        text: 'こんにちは',
      })?.posterIconUrl,
    ).toBeNull();
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        posterIconUrl: 'http://example.com/icon.jpg',
        text: 'こんにちは',
      })?.posterIconUrl,
    ).toBeNull();
  });
});

describe('主催者のチャットアイコン（organizerIconUrl）', () => {
  it('チャット設定の正規化に含まれる（未設定は null）', () => {
    const normalized = normalizeSiteChatSettings({
      ...emptySiteChatSettings(),
      organizerIconUrl: ' https://example.com/org.jpg ',
    });
    expect(normalized.organizerIconUrl).toBe('https://example.com/org.jpg');
    expect(
      normalizeSiteChatSettings({ ...emptySiteChatSettings() })
        .organizerIconUrl,
    ).toBeNull();
    expect(() =>
      normalizeSiteChatSettings({
        ...emptySiteChatSettings(),
        organizerIconUrl: 'http://example.com/org.jpg',
      }),
    ).toThrow();
  });

  it('読み取り時は壊れた値を null に倒す', () => {
    expect(
      parseSiteChatSettings({ organizerIconUrl: 'http://x' })
        .organizerIconUrl,
    ).toBeNull();
    expect(parseSiteChatSettings({ organizerIconUrl: 42 }).organizerIconUrl)
      .toBeNull();
    expect(emptySiteChatSettings().organizerIconUrl).toBeNull();
  });
});

describe('evaluateChatPostQuota（1分20件まで）', () => {
  const t0 = 1_700_000_000_000;

  it('初回は許可され、ウィンドウが始まる', () => {
    const result = evaluateChatPostQuota(emptyChatRateState(), t0);
    expect(result).toEqual({
      allowed: true,
      next: { windowStartMs: t0, count: 1 },
    });
  });

  it('上限までは許可、上限到達で拒否し retryAfterSeconds を返す', () => {
    const atLimit = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE - 1 },
      t0 + 10_000,
    );
    expect(atLimit.allowed).toBe(true);
    const over = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE },
      t0 + 10_000,
    );
    expect(over.allowed).toBe(false);
    if (!over.allowed) {
      expect(over.retryAfterSeconds).toBe(50);
    }
  });

  it('1分経過でウィンドウが切り替わり再び許可される', () => {
    const result = evaluateChatPostQuota(
      { windowStartMs: t0, count: CHAT_POST_RATE_LIMIT_PER_MINUTE },
      t0 + 60_000,
    );
    expect(result).toEqual({
      allowed: true,
      next: { windowStartMs: t0 + 60_000, count: 1 },
    });
  });

  it('readChatRateState は壊れた値を空状態に倒す', () => {
    expect(readChatRateState(null)).toEqual(emptyChatRateState());
    expect(readChatRateState({ windowStartMs: 'x', count: -1 })).toEqual(
      emptyChatRateState(),
    );
    expect(readChatRateState({ windowStartMs: t0, count: 3 })).toEqual({
      windowStartMs: t0,
      count: 3,
    });
  });
});

describe('shopChatAvailable / shopOpenChatAvailable', () => {
  it('マスターオフでは常に不可', () => {
    expect(
      shopChatAvailable(chatWith({ enabled: false, shopMode: 'free' }), false),
    ).toBe(false);
  });

  it('free は全店可、off は不可', () => {
    expect(
      shopChatAvailable(chatWith({ enabled: true, shopMode: 'free' }), false),
    ).toBe(true);
    expect(
      shopChatAvailable(chatWith({ enabled: true, shopMode: 'off' }), true),
    ).toBe(false);
  });

  it('paid は参加店の有効化フラグが立った店だけ', () => {
    const chat = chatWith({
      enabled: true,
      shopMode: 'paid',
      shopChatPrice: 3000,
    });
    expect(shopChatAvailable(chat, true)).toBe(true);
    expect(shopChatAvailable(chat, false)).toBe(false);
  });

  it('オープンチャットは shopOpenEnabled と客チャットの可否の両方が必要', () => {
    const chat = chatWith({
      enabled: true,
      shopMode: 'free',
      shopOpenEnabled: true,
    });
    expect(shopOpenChatAvailable(chat, false)).toBe(true);
    expect(
      shopOpenChatAvailable({ ...chat, shopOpenEnabled: false }, false),
    ).toBe(false);
  });
});

describe('normalizeSiteChatSettings / parseSiteChatSettings', () => {
  it('未指定は全オフの既定', () => {
    expect(normalizeSiteChatSettings(undefined)).toEqual(
      emptySiteChatSettings(),
    );
    expect(parseSiteChatSettings(null)).toEqual(emptySiteChatSettings());
  });

  it('有料モードは金額が必須で、範囲外はエラー', () => {
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: null }),
    ).toThrow();
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 10 }),
    ).toThrow();
    expect(
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 3000 }),
    ).toMatchObject({ shopMode: 'paid', shopChatPrice: 3000 });
  });

  it('不正なモードと非 boolean はエラー（保存時）／既定に倒す（読取時）', () => {
    expect(() => normalizeSiteChatSettings({ shopMode: 'weird' })).toThrow();
    expect(() => normalizeSiteChatSettings({ enabled: 'yes' })).toThrow();
    expect(
      parseSiteChatSettings({ shopMode: 'weird', enabled: 'yes' }),
    ).toEqual(emptySiteChatSettings());
  });
});

describe('siteChatVisible / appChatVisible', () => {
  it('マスター＋表示＋機能の3点が揃ったときだけ表示できる', () => {
    const base = chatWith({
      enabled: true,
      displaySite: true,
      displayApp: true,
      inquiryEnabled: true,
    });
    expect(siteChatVisible(base)).toBe(true);
    expect(appChatVisible(base)).toBe(true);
    expect(siteChatVisible({ ...base, enabled: false })).toBe(false);
    expect(siteChatVisible({ ...base, displaySite: false })).toBe(false);
    expect(appChatVisible({ ...base, displayApp: false })).toBe(false);
    // 機能が全部オフなら表示しない
    expect(
      siteChatVisible(chatWith({ enabled: true, displaySite: true })),
    ).toBe(false);
  });
});

describe('画像メッセージ（parse・入力検証）', () => {
  it('画像だけの発言も変換できる（本文は空）', () => {
    expect(
      parseChatMessage('m1', {
        sender: 'member',
        text: '',
        imageUrl: 'https://example.com/chat-images/a.jpg',
        createdAt: '2026-12-31T10:00:00.000Z',
      }),
    ).toMatchObject({
      text: '',
      imageUrl: 'https://example.com/chat-images/a.jpg',
    });
  });

  it('https でない画像URLは捨て、本文も無ければ発言ごと捨てる', () => {
    expect(
      parseChatMessage('m1', {
        sender: 'member',
        text: '',
        imageUrl: 'http://example.com/a.jpg',
      }),
    ).toBeNull();
  });

  it('翻訳キャッシュは対応言語の文字列だけを拾う', () => {
    expect(
      parseChatMessage('m1', {
        sender: 'organizer',
        text: 'Hello',
        translations: { en: 'こんにちは', fr: 'bonjour', ja: 42 },
      })?.translations,
    ).toEqual({ en: 'こんにちは' });
  });

  it('オープンチャットでも画像と翻訳キャッシュを読む', () => {
    expect(
      parseOpenChatMessage('o1', {
        roomId: 'site',
        memberId: 'm1',
        name: '参加者',
        text: '',
        imageUrl: 'https://example.com/a.png',
        translations: { ko: '사진' },
      }),
    ).toMatchObject({
      imageUrl: 'https://example.com/a.png',
      translations: { ko: '사진' },
    });
  });

  it('normalizeChatMessageInput: 本文だけ／画像だけ／両方を受け付ける', () => {
    expect(normalizeChatMessageInput({ text: ' こんにちは ' })).toEqual({
      text: 'こんにちは',
      imageUrl: null,
    });
    expect(
      normalizeChatMessageInput({
        imageUrl: 'https://example.com/a.jpg',
      }),
    ).toEqual({ text: '', imageUrl: 'https://example.com/a.jpg' });
    expect(() => normalizeChatMessageInput({})).toThrow();
    expect(() => normalizeChatMessageInput({ text: '  ' })).toThrow();
    expect(() =>
      normalizeChatMessageInput({ imageUrl: 'http://example.com/a.jpg' }),
    ).toThrow();
  });

  it('validateChatImage: 形式とサイズ上限', () => {
    expect(validateChatImage({ contentType: 'image/jpeg', size: 100 })).toEqual(
      { ok: true, extension: 'jpg' },
    );
    expect(validateChatImage({ contentType: 'image/gif', size: 100 }).ok).toBe(
      false,
    );
    expect(
      validateChatImage({
        contentType: 'image/png',
        size: CHAT_IMAGE_MAX_BYTES + 1,
      }).ok,
    ).toBe(false);
    expect(validateChatImage({ contentType: 'image/png', size: 0 }).ok).toBe(
      false,
    );
  });

  it('chatImageStoragePath は chat-images 配下', () => {
    expect(chatImageStoragePath('ev1', 'a.jpg')).toBe(
      'events/ev1/chat-images/a.jpg',
    );
  });
});

describe('主催者のひとこと（organizerComment）', () => {
  it('保存時: 前後空白と改行を整え、上限を超えたらエラー', () => {
    expect(normalizeOrganizerComment('  よろしくお願いします\n')).toBe(
      'よろしくお願いします',
    );
    expect(normalizeOrganizerComment('あ\nい')).toBe('あ い');
    expect(normalizeOrganizerComment('')).toBe('');
    expect(() =>
      normalizeOrganizerComment('あ'.repeat(MAX_ORGANIZER_COMMENT_LENGTH + 1)),
    ).toThrow();
    expect(() => normalizeOrganizerComment(42)).toThrow();
  });

  it('チャット設定の正規化に含まれる', () => {
    const normalized = normalizeSiteChatSettings({
      ...emptySiteChatSettings(),
      organizerComment: ' 町おこしのご案内 ',
    });
    expect(normalized.organizerComment).toBe('町おこしのご案内');
  });

  it('読み取り時は防御的に切り詰める（壊れた値でも落とさない）', () => {
    const parsed = parseSiteChatSettings({
      organizerComment: 'あ'.repeat(MAX_ORGANIZER_COMMENT_LENGTH + 20),
    });
    expect(parsed.organizerComment).toHaveLength(MAX_ORGANIZER_COMMENT_LENGTH);
    expect(parseSiteChatSettings({ organizerComment: 42 }).organizerComment).toBe(
      '',
    );
    expect(emptySiteChatSettings().organizerComment).toBe('');
  });
});

describe('chatPushPreview（プッシュ本文）', () => {
  it('本文は80文字で切り、画像だけなら絵文字で示す', () => {
    expect(chatPushPreview('こんにちは')).toBe('こんにちは');
    expect(chatPushPreview('あ'.repeat(100))).toHaveLength(80);
    expect(chatPushPreview('', 'https://example.com/a.png')).toBe('📷 画像');
    expect(chatPushPreview('  ')).toBe('📷');
  });
});

describe('mergePushTokens（運営側トークンの保持）', () => {
  it('重複を寄せ、上限を超えたら古い順に外す', () => {
    expect(mergePushTokens(['a', 'b'], 'b', 5)).toEqual({
      tokens: ['a', 'b'],
      dropped: [],
    });
    expect(mergePushTokens(['a', 'b', 'c'], 'd', 3)).toEqual({
      tokens: ['b', 'c', 'd'],
      dropped: ['a'],
    });
    expect(mergePushTokens([], 'x')).toEqual({ tokens: ['x'], dropped: [] });
  });

  it('保存値の防御的読み取り', () => {
    expect(parsePushTokens(['a', 1, '', 'b'])).toEqual(['a', 'b']);
    expect(parsePushTokens('a')).toEqual([]);
    expect(parsePushTokens(undefined)).toEqual([]);
  });
});

describe('buildChatPushMessage（閉じている間も出る形）', () => {
  it('data と apns alert の両方に表示内容とタップ先を持つ', () => {
    const msg = buildChatPushMessage('tok', {
      title: '店｜チャットに返信がありました',
      body: 'ありがとうございます',
      url: '/e/ev1/chat/th1',
      iconUrl: '/icon-192x192.png',
      kind: 'chat-reply',
      eventId: 'ev1',
    });
    expect(msg.token).toBe('tok');
    expect(msg.data).toMatchObject({
      title: '店｜チャットに返信がありました',
      body: 'ありがとうございます',
      url: '/e/ev1/chat/th1',
      kind: 'chat-reply',
      eventId: 'ev1',
    });
    expect(msg.apns.payload.aps.alert).toEqual({
      title: '店｜チャットに返信がありました',
      body: 'ありがとうございます',
    });
    expect(msg.android.priority).toBe('high');
    // 閉じている間も後回しにされないよう高優先度（配信プッシュと同じ）
    expect(msg.webpush.headers).toEqual({ Urgency: 'high' });
    expect(msg.webpush.fcmOptions.link).toBe('/e/ev1/chat/th1');
  });
});

describe('チャットプッシュのタップ先', () => {
  it('各画面への相対パスを返す', () => {
    expect(memberChatThreadUrl('ev1', 'th1')).toBe('/e/ev1/chat/th1');
    expect(friendChatThreadUrl('ev1', 'th1')).toBe('/e/ev1/chat/member/th1');
    expect(exhibitorChatUrl('ev1')).toBe('/e/ev1/shop/chat');
    expect(organizerChatUrl('ev1')).toBe('/event-admin/ev1/chat');
    expect(openChatRoomUrl('ev1', 'site')).toBe('/e/ev1/chat/open/site');
  });
});
