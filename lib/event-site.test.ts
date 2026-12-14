import { describe, expect, it } from 'vitest';
import {
  MAX_GOURMET_DEFINITION_LENGTH,
  MAX_SITE_DESCRIPTION_LENGTH,
  MAX_SITE_NOTES,
  normalizeGourmetDefinition,
  normalizeHeroImageUrl,
  normalizeSiteBlocks,
  normalizeSiteDescription,
  normalizeSiteIconUrl,
  normalizeSiteNotes,
  normalizeSitePageInput,
  normalizeThemeColor,
  normalizeTopVisual,
  parseGourmetDefinition,
  parseHeroImageUrl,
  parseSiteBlocks,
  parseSiteIconUrl,
  parseSiteNotes,
  parseSitePage,
  parseThemeColor,
  parseSiteSettings,
  parseTopVisual,
  appChatVisible,
  chatAnyFunctionOn,
  emptySiteChatSettings,
  normalizeSiteChatSettings,
  siteChatVisible,
  siteImageStoragePath,
} from './event-site';

describe('normalizeSiteDescription', () => {
  it('trims and returns the text', () => {
    expect(normalizeSiteDescription('  飯能カレーの祭典です  ')).toBe(
      '飯能カレーの祭典です',
    );
  });

  it('treats missing or blank as empty', () => {
    expect(normalizeSiteDescription(undefined)).toBe('');
    expect(normalizeSiteDescription(null)).toBe('');
    expect(normalizeSiteDescription('   ')).toBe('');
  });

  it('rejects non-strings and overlong text', () => {
    expect(() => normalizeSiteDescription(42)).toThrow();
    expect(() =>
      normalizeSiteDescription('あ'.repeat(MAX_SITE_DESCRIPTION_LENGTH + 1)),
    ).toThrow();
    expect(
      normalizeSiteDescription('あ'.repeat(MAX_SITE_DESCRIPTION_LENGTH)),
    ).toHaveLength(MAX_SITE_DESCRIPTION_LENGTH);
  });
});

describe('normalizeHeroImageUrl', () => {
  it('treats missing or blank as null', () => {
    expect(normalizeHeroImageUrl(undefined)).toBeNull();
    expect(normalizeHeroImageUrl(null)).toBeNull();
    expect(normalizeHeroImageUrl('  ')).toBeNull();
  });

  it('accepts https URLs and rejects others', () => {
    expect(normalizeHeroImageUrl('https://example.com/hero.jpg')).toBe(
      'https://example.com/hero.jpg',
    );
    expect(() => normalizeHeroImageUrl('http://example.com/hero.jpg')).toThrow();
    expect(() => normalizeHeroImageUrl(123)).toThrow();
  });
});

describe('parseHeroImageUrl', () => {
  it('returns null for anything that is not an https string', () => {
    expect(parseHeroImageUrl(undefined)).toBeNull();
    expect(parseHeroImageUrl('http://example.com/x.jpg')).toBeNull();
    expect(parseHeroImageUrl('https://example.com/x.jpg')).toBe(
      'https://example.com/x.jpg',
    );
  });
});

describe('normalizeSiteNotes', () => {
  it('keeps complete rows and drops fully empty rows', () => {
    expect(
      normalizeSiteNotes([
        { title: ' 開催日 ', body: ' 12月7日 ' },
        { title: '', body: '' },
        { title: '会場', body: '中央公園' },
      ]),
    ).toEqual([
      { title: '開催日', body: '12月7日' },
      { title: '会場', body: '中央公園' },
    ]);
  });

  it('treats missing as an empty list', () => {
    expect(normalizeSiteNotes(undefined)).toEqual([]);
    expect(normalizeSiteNotes(null)).toEqual([]);
  });

  it('rejects half-filled rows', () => {
    expect(() => normalizeSiteNotes([{ title: 'タイトルだけ', body: '' }])).toThrow();
    expect(() => normalizeSiteNotes([{ title: '', body: '本文だけ' }])).toThrow();
  });

  it('rejects overlong title and body', () => {
    expect(() =>
      normalizeSiteNotes([{ title: 'あ'.repeat(51), body: '本文' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteNotes([{ title: '題', body: 'あ'.repeat(501) }]),
    ).toThrow();
  });

  it('rejects more than the maximum number of notes', () => {
    const rows = Array.from({ length: MAX_SITE_NOTES + 1 }, (_, i) => ({
      title: `題${i}`,
      body: `本文${i}`,
    }));
    expect(() => normalizeSiteNotes(rows)).toThrow();
  });

  it('rejects non-array input and non-object rows', () => {
    expect(() => normalizeSiteNotes('x')).toThrow();
    expect(() => normalizeSiteNotes(['x'])).toThrow();
    expect(() => normalizeSiteNotes([{ title: 1, body: '本文' }])).toThrow();
  });
});

describe('parseSiteNotes', () => {
  it('drops invalid rows and caps the list', () => {
    const rows = [
      { title: '題0', body: '本文0' },
      { title: '', body: '本文だけ' },
      'garbage',
      ...Array.from({ length: 6 }, (_, i) => ({
        title: `題${i + 1}`,
        body: `本文${i + 1}`,
      })),
    ];
    const parsed = parseSiteNotes(rows);
    expect(parsed).toHaveLength(MAX_SITE_NOTES);
    expect(parsed[0]).toEqual({ title: '題0', body: '本文0' });
  });

  it('returns an empty list for non-arrays', () => {
    expect(parseSiteNotes(undefined)).toEqual([]);
    expect(parseSiteNotes({})).toEqual([]);
  });
});

describe('normalizeSiteIconUrl / parseSiteIconUrl', () => {
  it('未指定・空は null、https 以外は保存時に例外・読み取り時は null', () => {
    expect(normalizeSiteIconUrl(undefined)).toBeNull();
    expect(normalizeSiteIconUrl(null)).toBeNull();
    expect(normalizeSiteIconUrl('  ')).toBeNull();
    expect(normalizeSiteIconUrl('https://example.com/icon.png')).toBe(
      'https://example.com/icon.png',
    );
    expect(() => normalizeSiteIconUrl('http://example.com/icon.png')).toThrow();
    expect(() => normalizeSiteIconUrl(123)).toThrow();
    expect(parseSiteIconUrl(undefined)).toBeNull();
    expect(parseSiteIconUrl('http://example.com/icon.png')).toBeNull();
    expect(parseSiteIconUrl('https://example.com/icon.png')).toBe(
      'https://example.com/icon.png',
    );
  });
});

describe('normalizeGourmetDefinition / parseGourmetDefinition', () => {
  it('改行を保持し、前後の空白だけ落とす', () => {
    expect(
      normalizeGourmetDefinition('  地元産野菜を使うこと。\n味噌ベースのルー。  '),
    ).toBe('地元産野菜を使うこと。\n味噌ベースのルー。');
  });

  it('未指定・空白のみは空文字', () => {
    expect(normalizeGourmetDefinition(undefined)).toBe('');
    expect(normalizeGourmetDefinition(null)).toBe('');
    expect(normalizeGourmetDefinition('   ')).toBe('');
    expect(parseGourmetDefinition(undefined)).toBe('');
    expect(parseGourmetDefinition(42)).toBe('');
  });

  it('1000文字は通り、1001文字は保存時に例外・読み取り時は切り詰める', () => {
    const at1000 = 'あ'.repeat(MAX_GOURMET_DEFINITION_LENGTH);
    expect(normalizeGourmetDefinition(at1000)).toHaveLength(
      MAX_GOURMET_DEFINITION_LENGTH,
    );
    expect(() =>
      normalizeGourmetDefinition('あ'.repeat(MAX_GOURMET_DEFINITION_LENGTH + 1)),
    ).toThrow();
    expect(() => normalizeGourmetDefinition(42)).toThrow();
    expect(
      parseGourmetDefinition('あ'.repeat(MAX_GOURMET_DEFINITION_LENGTH + 100)),
    ).toHaveLength(MAX_GOURMET_DEFINITION_LENGTH);
  });
});

describe('normalizeThemeColor / parseThemeColor', () => {
  it('未指定・空は null（サイト既定）', () => {
    expect(normalizeThemeColor(undefined)).toBeNull();
    expect(normalizeThemeColor(null)).toBeNull();
    expect(normalizeThemeColor('   ')).toBeNull();
    expect(parseThemeColor(undefined)).toBeNull();
    expect(parseThemeColor('')).toBeNull();
  });

  it('#RRGGBB を小文字に正規化する', () => {
    expect(normalizeThemeColor('#8B5E34')).toBe('#8b5e34');
    expect(normalizeThemeColor(' #DD5E22 ')).toBe('#dd5e22');
    expect(parseThemeColor('#C73E2C')).toBe('#c73e2c');
  });

  it('形式が違うものは保存時に例外・読み取り時は null', () => {
    expect(() => normalizeThemeColor('8b5e34')).toThrow();
    expect(() => normalizeThemeColor('#8b5e3')).toThrow();
    expect(() => normalizeThemeColor('#8b5e345')).toThrow();
    expect(() => normalizeThemeColor('#gggggg')).toThrow();
    expect(() => normalizeThemeColor(123)).toThrow();
    expect(parseThemeColor('red')).toBeNull();
    expect(parseThemeColor('#12345')).toBeNull();
    expect(parseThemeColor(42)).toBeNull();
  });
});

describe('parseSiteSettings', () => {
  it('falls back to defaults when fields are absent (pre-feature projects)', () => {
    expect(parseSiteSettings(undefined)).toEqual({
      siteDescription: '',
      gourmetDefinition: '',
      heroImageUrl: null,
      topVisual: null,
      siteIconUrl: null,
      themeColor: null,
      siteNotes: [],
      topBlocks: [],
      chat: emptySiteChatSettings(),
    });
    expect(parseSiteSettings({})).toEqual({
      siteDescription: '',
      gourmetDefinition: '',
      heroImageUrl: null,
      topVisual: null,
      siteIconUrl: null,
      themeColor: null,
      siteNotes: [],
      topBlocks: [],
      chat: emptySiteChatSettings(),
    });
  });

  it('reads stored values', () => {
    expect(
      parseSiteSettings({
        siteDescription: '紹介文',
        gourmetDefinition: '地元産野菜を使うこと。\n味噌ベースのルー。',
        heroImageUrl: 'https://example.com/hero.jpg',
        topVisual: {
          mode: 'scrub',
          images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
        },
        siteIconUrl: 'https://example.com/icon.png',
        themeColor: '#DD5E22',
        siteNotes: [{ title: '題', body: '本文' }],
        topBlocks: [{ type: 'text', text: 'トップの説明' }],
      }),
    ).toEqual({
      siteDescription: '紹介文',
      gourmetDefinition: '地元産野菜を使うこと。\n味噌ベースのルー。',
      heroImageUrl: 'https://example.com/hero.jpg',
      topVisual: {
        mode: 'scrub',
        images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
      },
      siteIconUrl: 'https://example.com/icon.png',
      themeColor: '#dd5e22',
      siteNotes: [{ title: '題', body: '本文' }],
      topBlocks: [{ type: 'text', text: 'トップの説明' }],
      chat: emptySiteChatSettings(),
    });
  });

  it('reads stored chat settings and falls back to off on broken values', () => {
    expect(
      parseSiteSettings({
        chat: {
          enabled: true,
          displayApp: true,
          inquiryEnabled: true,
          shopMode: 'paid',
          shopChatPrice: 3000,
          organizerComment: ' よろしくお願いします ',
        },
      }).chat,
    ).toEqual({
      ...emptySiteChatSettings(),
      enabled: true,
      displayApp: true,
      inquiryEnabled: true,
      shopMode: 'paid',
      shopChatPrice: 3000,
      organizerComment: 'よろしくお願いします',
    });
    expect(parseSiteSettings({ chat: 'broken' }).chat).toEqual(
      emptySiteChatSettings(),
    );
    expect(
      parseSiteSettings({ chat: { shopMode: 'bogus', shopChatPrice: 10 } })
        .chat,
    ).toEqual(emptySiteChatSettings());
  });
});

describe('normalizeSiteChatSettings（チャット設定の保存時検証）', () => {
  it('未指定は全オフ', () => {
    expect(normalizeSiteChatSettings(undefined)).toEqual(
      emptySiteChatSettings(),
    );
    expect(normalizeSiteChatSettings(null)).toEqual(emptySiteChatSettings());
  });

  it('paid は金額必須で、金額の範囲も検証する', () => {
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid' }),
    ).toThrow('有料チャットの金額を入力してください');
    expect(() =>
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 10 }),
    ).toThrow('チャットの金額は50円〜1000000円の整数で指定してください');
    expect(
      normalizeSiteChatSettings({ shopMode: 'paid', shopChatPrice: 3000 })
        .shopChatPrice,
    ).toBe(3000);
  });

  it('不正な shopMode・boolean でないトグルはエラー', () => {
    expect(() => normalizeSiteChatSettings({ shopMode: 'x' })).toThrow(
      '参加店チャットの設定が不正です',
    );
    expect(() => normalizeSiteChatSettings({ enabled: 'yes' })).toThrow(
      'チャットのオンオフの形式が不正です',
    );
  });

  it('表示判定: マスター＋表示＋機能のどれか', () => {
    const base = {
      ...emptySiteChatSettings(),
      enabled: true,
      displaySite: true,
      displayApp: true,
    };
    expect(siteChatVisible(base)).toBe(false);
    expect(appChatVisible(base)).toBe(false);
    expect(siteChatVisible({ ...base, inquiryEnabled: true })).toBe(true);
    expect(appChatVisible({ ...base, openEnabled: true })).toBe(true);
    expect(siteChatVisible({ ...base, displaySite: false, inquiryEnabled: true })).toBe(false);
    expect(appChatVisible({ ...base, enabled: false, inquiryEnabled: true })).toBe(false);
    expect(chatAnyFunctionOn({ ...base, shopMode: 'free' })).toBe(true);
    expect(chatAnyFunctionOn({ ...base, organizerShopEnabled: true })).toBe(true);
  });
});

describe('normalizeTopVisual', () => {
  it('treats missing or null as unset', () => {
    expect(normalizeTopVisual(undefined)).toBeNull();
    expect(normalizeTopVisual(null)).toBeNull();
  });

  it('drops blank rows and falls back to unset when nothing remains', () => {
    expect(
      normalizeTopVisual({ mode: 'scrub', images: ['', '  '] }),
    ).toBeNull();
    expect(normalizeTopVisual({ mode: 'single', images: [] })).toBeNull();
  });

  it('keeps mode and trims URLs', () => {
    expect(
      normalizeTopVisual({
        mode: 'scrub',
        images: [' https://example.com/a.jpg ', '', 'https://example.com/b.jpg'],
      }),
    ).toEqual({
      mode: 'scrub',
      images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
    });
    expect(
      normalizeTopVisual({ images: ['https://example.com/a.jpg'] }),
    ).toEqual({ mode: 'single', images: ['https://example.com/a.jpg'] });
  });

  it('rejects invalid mode, non-https URLs and more than 7 images', () => {
    expect(() =>
      normalizeTopVisual({ mode: 'fade', images: ['https://example.com/a.jpg'] }),
    ).toThrow();
    expect(() =>
      normalizeTopVisual({ mode: 'single', images: ['http://example.com/a.jpg'] }),
    ).toThrow();
    expect(() =>
      normalizeTopVisual({
        mode: 'scrub',
        images: Array.from(
          { length: 8 },
          (_, i) => `https://example.com/${i}.jpg`,
        ),
      }),
    ).toThrow();
    expect(() => normalizeTopVisual('scrub')).toThrow();
  });
});

describe('parseTopVisual', () => {
  it('returns null for anything unusable', () => {
    expect(parseTopVisual(undefined)).toBeNull();
    expect(parseTopVisual(null)).toBeNull();
    expect(parseTopVisual({ mode: 'scrub' })).toBeNull();
    expect(parseTopVisual({ mode: 'scrub', images: [] })).toBeNull();
    expect(
      parseTopVisual({ mode: 'scrub', images: ['http://example.com/a.jpg'] }),
    ).toBeNull();
  });

  it('drops invalid URLs, caps at 7 and defaults the mode to single', () => {
    expect(
      parseTopVisual({
        mode: 'scrub',
        images: [
          'https://example.com/a.jpg',
          'not-a-url',
          ...Array.from(
            { length: 8 },
            (_, i) => `https://example.com/${i}.jpg`,
          ),
        ],
      }),
    ).toEqual({
      mode: 'scrub',
      images: [
        'https://example.com/a.jpg',
        ...Array.from(
          { length: 6 },
          (_, i) => `https://example.com/${i}.jpg`,
        ),
      ],
    });
    expect(
      parseTopVisual({ images: ['https://example.com/a.jpg'] }),
    ).toEqual({ mode: 'single', images: ['https://example.com/a.jpg'] });
  });
});

describe('siteImageStoragePath', () => {
  it('stores under events/{eventId}/site-images/', () => {
    expect(siteImageStoragePath('ev-1', 'abc.jpg')).toBe(
      'events/ev-1/site-images/abc.jpg',
    );
  });
});

describe('normalizeSiteBlocks / parseSiteBlocks', () => {
  it('未指定は空配列', () => {
    expect(normalizeSiteBlocks(undefined)).toEqual([]);
    expect(normalizeSiteBlocks(null)).toEqual([]);
    expect(parseSiteBlocks(undefined)).toEqual([]);
    expect(parseSiteBlocks('x')).toEqual([]);
  });

  it('基本ブロックを正規化する（前後空白の除去・既定値）', () => {
    expect(
      normalizeSiteBlocks([
        { type: 'text', text: ' 本文 ' },
        { type: 'heading-text', heading: ' 見出し ', text: '本文' },
        { type: 'image', imageUrl: ' https://example.com/a.jpg ' },
        {
          type: 'text-image',
          heading: '',
          text: '本文',
          imageUrl: 'https://example.com/b.jpg',
        },
        {
          type: 'images-row',
          imageUrls: [
            'https://example.com/1.jpg',
            'https://example.com/2.jpg',
            'https://example.com/3.jpg',
          ],
        },
      ]),
    ).toEqual([
      { type: 'text', text: '本文' },
      { type: 'heading-text', level: 2, heading: '見出し', text: '本文' },
      { type: 'image', imageUrl: 'https://example.com/a.jpg' },
      {
        type: 'text-image',
        level: 2,
        heading: '',
        text: '本文',
        imageUrl: 'https://example.com/b.jpg',
        imageSide: 'right',
      },
      {
        type: 'images-row',
        imageUrls: [
          'https://example.com/1.jpg',
          'https://example.com/2.jpg',
          'https://example.com/3.jpg',
        ],
      },
    ]);
  });

  it('不正なブロックは保存時に例外、読み取り時は捨てる', () => {
    expect(() =>
      normalizeSiteBlocks([{ type: 'image', imageUrl: 'http://example.com/a.jpg' }]),
    ).toThrow();
    expect(() => normalizeSiteBlocks([{ type: 'unknown' }])).toThrow();
    expect(() => normalizeSiteBlocks([{ type: 'text', text: ' ' }])).toThrow();
    expect(
      parseSiteBlocks([
        { type: 'image', imageUrl: 'http://example.com/a.jpg' },
        { type: 'unknown' },
        { type: 'text', text: '残る' },
      ]),
    ).toEqual([{ type: 'text', text: '残る' }]);
  });

  it('リンクブロック（ページ）は pageId だけを持つ', () => {
    expect(
      normalizeSiteBlocks([
        { type: 'link', label: ' ルールはこちら ', pageId: ' page-1 ' },
      ]),
    ).toEqual([{ type: 'link', label: 'ルールはこちら', pageId: 'page-1' }]);
    expect(
      parseSiteBlocks([
        { type: 'link', label: 'ルールはこちら', pageId: 'page-1' },
      ]),
    ).toEqual([{ type: 'link', label: 'ルールはこちら', pageId: 'page-1' }]);
  });

  it('リンクブロック（外部URL）は https のときだけ通る', () => {
    expect(
      normalizeSiteBlocks([
        { type: 'link', label: '公式サイト', url: ' https://example.com/ ' },
      ]),
    ).toEqual([
      { type: 'link', label: '公式サイト', url: 'https://example.com/' },
    ]);
    expect(() =>
      normalizeSiteBlocks([
        { type: 'link', label: '公式サイト', url: 'http://example.com/' },
      ]),
    ).toThrow();
    expect(
      parseSiteBlocks([
        { type: 'link', label: '公式サイト', url: 'http://example.com/' },
      ]),
    ).toEqual([]);
  });

  it('リンクブロックは pageId と url の両方・どちらも無しを弾く', () => {
    expect(() =>
      normalizeSiteBlocks([
        {
          type: 'link',
          label: 'リンク',
          pageId: 'page-1',
          url: 'https://example.com/',
        },
      ]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([{ type: 'link', label: 'リンク' }]),
    ).toThrow();
    expect(() =>
      normalizeSiteBlocks([{ type: 'link', label: ' ', pageId: 'page-1' }]),
    ).toThrow();
    // 読み取り時は pageId を優先し、どちらも無ければ捨てる
    expect(
      parseSiteBlocks([
        {
          type: 'link',
          label: 'リンク',
          pageId: 'page-1',
          url: 'https://example.com/',
        },
        { type: 'link', label: 'リンク2' },
      ]),
    ).toEqual([{ type: 'link', label: 'リンク', pageId: 'page-1' }]);
  });
});

describe('normalizeSitePageInput / parseSitePage', () => {
  it('タグ表示は未指定なら出す（true）、明示 false はそのまま', () => {
    expect(
      normalizeSitePageInput({ title: 'ルール', blocks: [] }),
    ).toMatchObject({ published: false, showTag: true, sortOrder: 0 });
    expect(
      normalizeSitePageInput({ title: 'ルール', blocks: [], showTag: false }),
    ).toMatchObject({ showTag: false });
    expect(parseSitePage('p1', { title: 'ルール' }).showTag).toBe(true);
    expect(
      parseSitePage('p1', { title: 'ルール', showTag: false }).showTag,
    ).toBe(false);
  });

  it('タイトル必須・長さ上限を検証する', () => {
    expect(() => normalizeSitePageInput({ title: ' ', blocks: [] })).toThrow();
    expect(() =>
      normalizeSitePageInput({ title: 'あ'.repeat(61), blocks: [] }),
    ).toThrow();
  });

  it('parseSitePage は不正な項目を既定値に倒す', () => {
    expect(
      parseSitePage('p1', {
        title: ' ルール ',
        topImageUrl: 'http://example.com/x.jpg',
        blocks: [{ type: 'text', text: '本文' }],
        published: true,
        sortOrder: 3,
      }),
    ).toMatchObject({
      id: 'p1',
      title: 'ルール',
      topImageUrl: null,
      published: true,
      sortOrder: 3,
    });
  });
});
