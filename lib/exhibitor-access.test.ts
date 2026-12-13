// lib/exhibitor-access.test.ts
import { describe, expect, it, vi } from 'vitest';
import {
  ACCESS_CODE_ALPHABET,
  ACCESS_CODE_LENGTH,
  APP_ORIGIN,
  authenticateExhibitor,
  buildExhibitorPasswordEmail,
  buildExhibitorPasswordReissueEmail,
  ExhibitorAccessError,
  exhibitorRedeemUrl,
  exhibitorSessionUid,
  generateAccessCode,
  hashAccessCode,
  isValidExhibitorEmail,
  normalizeAccessCode,
  normalizeExhibitorEmail,
  parseRegistrationAddress,
  registerExhibitor,
  reissueExhibitorPassword,
  requestExhibitorPasswordReset,
  resolveAppOrigin,
  verifyAccessCode,
  type ExhibitorAccessDeps,
  type StoredExhibitorAccess,
} from './exhibitor-access';

const EVENT_ID = 'event-1';
const EMAIL = 'exhibitor@example.com';

interface FakeRecord extends StoredExhibitorAccess {
  lang: string;
}

function fakeDeps(seed: FakeRecord[] = []) {
  const records = new Map<string, FakeRecord>();
  for (const record of seed) records.set(record.id, { ...record });
  let nextId = seed.length + 1;
  const sent: Array<{ to: string; subject: string; html: string }> = [];

  const store: ExhibitorAccessDeps['store'] = {
    findByEmail: vi.fn(async (_eventId: string, email: string) => {
      for (const record of records.values()) {
        if (record.email === email) return { ...record };
      }
      return null;
    }),
    getById: vi.fn(async (_eventId: string, exhibitorId: string) => {
      const record = records.get(exhibitorId);
      return record ? { ...record } : null;
    }),
    createExhibitor: vi.fn(
      async (
        _eventId: string,
        input: {
          name: string;
          email: string;
          lang: 'ja';
          kind: 'shop' | 'advertiser';
        },
      ) => {
        const id = `exhibitor-${nextId++}`;
        records.set(id, {
          id,
          name: input.name,
          email: input.email,
          accessCodeHash: null,
          lang: input.lang,
          kind: input.kind,
          closed: false,
        });
        return { id };
      },
    ),
    setAccessCodeHash: vi.fn(
      async (_eventId: string, exhibitorId: string, encodedHash: string) => {
        const record = records.get(exhibitorId);
        if (record) record.accessCodeHash = encodedHash;
      },
    ),
    setEmail: vi.fn(
      async (_eventId: string, exhibitorId: string, email: string) => {
        const record = records.get(exhibitorId);
        if (record) record.email = email;
      },
    ),
  };
  const sendMail = vi.fn(
    async (args: { to: string; subject: string; html: string }) => {
      sent.push(args);
      return { success: true };
    },
  );
  return { deps: { store, sendMail } as ExhibitorAccessDeps, records, sent, store, sendMail };
}

/** メール本文から発行されたコードを取り出す（テスト専用）。 */
function codeFromMail(html: string): string {
  const match = html.match(/<strong>([A-Z0-9]+)<\/strong>/);
  if (!match) throw new Error('mail does not contain a code');
  return match[1];
}

describe('generateAccessCode', () => {
  it('指定の長さで、読み間違えやすい文字を含まない', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateAccessCode();
      expect(code).toHaveLength(ACCESS_CODE_LENGTH);
      for (const ch of code) {
        expect(ACCESS_CODE_ALPHABET).toContain(ch);
      }
      expect(code).not.toMatch(/[01OIL]/);
    }
  });

  it('呼び出しごとに異なるコードになる', () => {
    const codes = new Set(Array.from({ length: 20 }, () => generateAccessCode()));
    expect(codes.size).toBe(20);
  });
});

describe('hashAccessCode / verifyAccessCode', () => {
  it('正しいコードだけ通る', async () => {
    const code = generateAccessCode();
    const stored = await hashAccessCode(code);
    await expect(verifyAccessCode(code, stored)).resolves.toBe(true);
    await expect(verifyAccessCode('ZZZZZZZZZZ', stored)).resolves.toBe(false);
  });

  it('同じコードでも salt でハッシュが変わり、どちらも照合できる', async () => {
    const code = generateAccessCode();
    const a = await hashAccessCode(code);
    const b = await hashAccessCode(code);
    expect(a).not.toBe(b);
    await expect(verifyAccessCode(code, a)).resolves.toBe(true);
    await expect(verifyAccessCode(code, b)).resolves.toBe(true);
  });

  it('保存値が無い・壊れている場合は false', async () => {
    await expect(verifyAccessCode('ABCDEFGHJK', null)).resolves.toBe(false);
    await expect(verifyAccessCode('ABCDEFGHJK', undefined)).resolves.toBe(false);
    await expect(verifyAccessCode('ABCDEFGHJK', 'not-a-hash')).resolves.toBe(false);
    await expect(verifyAccessCode('ABCDEFGHJK', 'scrypt$x$y$z')).resolves.toBe(false);
  });

  it('平文は保存されない（エンコード形式で持つ）', async () => {
    const code = generateAccessCode();
    const stored = await hashAccessCode(code);
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(stored).not.toContain(code);
  });
});

describe('メールアドレスの正規化と検証', () => {
  it('前後空白と大文字を正規化する', () => {
    expect(normalizeExhibitorEmail('  Foo@Example.COM ')).toBe('foo@example.com');
  });

  it('形式検証', () => {
    expect(isValidExhibitorEmail('a@example.com')).toBe(true);
    expect(isValidExhibitorEmail('a@example')).toBe(false);
    expect(isValidExhibitorEmail('a b@example.com')).toBe(false);
    expect(isValidExhibitorEmail('@example.com')).toBe(false);
    expect(isValidExhibitorEmail('')).toBe(false);
  });

  it('コード入力は大文字化して照合する', () => {
    expect(normalizeAccessCode(' abcd2345 ')).toBe('ABCD2345');
  });
});

describe('registerExhibitor', () => {
  it('登録するとコードが発行され、メールで送られ、ハッシュで保存される', async () => {
    const { deps, records, sent } = fakeDeps();
    const result = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: '  Exhibitor@Example.com ' },
      deps,
    );
    expect(result.email).toBe(EMAIL);
    expect(result.mailSent).toBe(true);
    expect(result).not.toHaveProperty('code');

    const record = records.get(result.exhibitorId);
    expect(record?.email).toBe(EMAIL);
    expect(record?.accessCodeHash).toMatch(/^scrypt\$/);

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(EMAIL);
    const code = codeFromMail(sent[0].html);
    await expect(verifyAccessCode(code, record!.accessCodeHash)).resolves.toBe(true);
  });

  it('種類を指定しなければ参加店（shop）として作成される', async () => {
    const { deps, records } = fakeDeps();
    const result = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    expect(records.get(result.exhibitorId)?.kind).toBe('shop');
  });

  it('協賛（advertiser）として作成でき、招待メールは広告主ログイン画面へ案内する', async () => {
    const { deps, records, sent } = fakeDeps();
    const result = await registerExhibitor(
      {
        eventId: EVENT_ID,
        name: '協賛企業',
        email: EMAIL,
        kind: 'advertiser',
      },
      deps,
    );
    expect(records.get(result.exhibitorId)?.kind).toBe('advertiser');
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toContain('広告主ログイン');
    expect(sent[0].html).toContain(`/e/${EVENT_ID}/advertiser-login`);
    expect(sent[0].html).toContain('広告主として登録');
    expect(sent[0].html).not.toContain('参加店ログイン');
    expect(sent[0].html).not.toContain(`/e/${EVENT_ID}/redeem`);
  });

  it('同一イベント内で同じメールは重複登録できない（大文字小文字を問わない）', async () => {
    const { deps, sent } = fakeDeps();
    await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    await expect(
      registerExhibitor(
        { eventId: EVENT_ID, name: '別の名前', email: 'EXHIBITOR@EXAMPLE.COM' },
        deps,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(sent).toHaveLength(1);
  });

  it('メール形式が不正なら 400 で、作成も送信もしない', async () => {
    const { deps, store, sendMail } = fakeDeps();
    await expect(
      registerExhibitor(
        { eventId: EVENT_ID, name: 'テスト出店者', email: 'not-an-email' },
        deps,
      ),
    ).rejects.toBeInstanceOf(ExhibitorAccessError);
    expect(store.createExhibitor).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('メールが空なら 400', async () => {
    const { deps } = fakeDeps();
    await expect(
      registerExhibitor({ eventId: EVENT_ID, name: 'テスト出店者', email: ' ' }, deps),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('メール送信に失敗しても登録は成立し、mailSent=false で返る', async () => {
    const { deps, records } = fakeDeps();
    deps.sendMail = vi.fn(async () => ({ success: false, error: 'smtp down' }));
    const result = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    expect(result.mailSent).toBe(false);
    expect(records.get(result.exhibitorId)?.accessCodeHash).toMatch(/^scrypt\$/);
  });
});

describe('消込ページ URL', () => {
  it('既定では本番 origin の /e/{eventId}/redeem になる', () => {
    expect(resolveAppOrigin()).toBe(APP_ORIGIN);
    expect(exhibitorRedeemUrl(EVENT_ID)).toBe(`${APP_ORIGIN}/e/${EVENT_ID}/redeem`);
  });

  it('NEXT_PUBLIC_APP_ORIGIN があればそちらを優先し、末尾スラッシュを除く', () => {
    const original = process.env.NEXT_PUBLIC_APP_ORIGIN;
    process.env.NEXT_PUBLIC_APP_ORIGIN = 'https://example.com/';
    try {
      expect(resolveAppOrigin()).toBe('https://example.com');
      expect(exhibitorRedeemUrl(EVENT_ID)).toBe(
        `https://example.com/e/${EVENT_ID}/redeem`,
      );
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_ORIGIN;
      else process.env.NEXT_PUBLIC_APP_ORIGIN = original;
    }
  });

  it('登録・再発行メールの本文にログインURLが含まれる', async () => {
    const { deps, sent } = fakeDeps();
    const registered = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    expect(sent[0].html).toContain(
      `ログインURL: ${APP_ORIGIN}/e/${EVENT_ID}/redeem`,
    );

    await reissueExhibitorPassword(
      { eventId: EVENT_ID, exhibitorId: registered.exhibitorId },
      deps,
    );
    expect(sent[1].html).toContain(
      `ログインURL: ${APP_ORIGIN}/e/${EVENT_ID}/redeem`,
    );
  });

  it('メール本文は ログインIDの説明 → パスワード → ログインURL の順に並ぶ', async () => {
    const { deps, sent } = fakeDeps();
    await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    const html = sent[0].html;
    const idIndex = html.indexOf('ログインIDは ご登録のメールアドレスです');
    const codeIndex = html.indexOf('パスワード:');
    const urlIndex = html.indexOf('ログインURL:');
    expect(idIndex).toBeGreaterThanOrEqual(0);
    expect(codeIndex).toBeGreaterThan(idIndex);
    expect(urlIndex).toBeGreaterThan(codeIndex);
  });

  it('メールビルダーは eventId からログインURLを組み立てる', () => {
    const registered = buildExhibitorPasswordEmail({
      exhibitorName: 'テスト出店者',
      eventId: EVENT_ID,
      code: 'ABCDEFGHJK',
    });
    expect(registered.html).toContain(`${APP_ORIGIN}/e/${EVENT_ID}/redeem`);
    expect(registered.html).toContain('ログインIDは ご登録のメールアドレスです');
    const reissued = buildExhibitorPasswordReissueEmail({
      exhibitorName: 'テスト出店者',
      eventId: EVENT_ID,
      code: 'ABCDEFGHJK',
    });
    expect(reissued.html).toContain(`${APP_ORIGIN}/e/${EVENT_ID}/redeem`);
    expect(reissued.html).toContain('ログインIDは ご登録のメールアドレスです');
  });

  it('協賛（広告主）宛は広告主の文面と専用ログインURLになる', () => {
    const registered = buildExhibitorPasswordEmail({
      exhibitorName: '協賛企業',
      eventId: EVENT_ID,
      code: 'ABCDEFGHJK',
      kind: 'advertiser',
    });
    expect(registered.subject).toBe('広告主ログイン用パスワードのお知らせ');
    expect(registered.html).toContain(
      `${APP_ORIGIN}/e/${EVENT_ID}/advertiser-login`,
    );
    expect(registered.html).toContain('広告主として登録されました');
    expect(registered.html).not.toContain('消込ページ');
    const reissued = buildExhibitorPasswordReissueEmail({
      exhibitorName: '協賛企業',
      eventId: EVENT_ID,
      code: 'ABCDEFGHJK',
      kind: 'advertiser',
    });
    expect(reissued.subject).toBe('広告主ログイン用パスワード再発行のお知らせ');
    expect(reissued.html).toContain(
      `${APP_ORIGIN}/e/${EVENT_ID}/advertiser-login`,
    );
    expect(reissued.html).toContain('広告主ログイン用パスワードを再発行しました');
  });
});

describe('authenticateExhibitor', () => {
  it('発行されたコードでログインできる（小文字入力も可）', async () => {
    const { deps, sent } = fakeDeps();
    const result = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    const code = codeFromMail(sent[0].html);
    const authed = await authenticateExhibitor(
      { eventId: EVENT_ID, email: EMAIL, code: code.toLowerCase() },
      deps,
    );
    expect(authed?.exhibitorId).toBe(result.exhibitorId);
  });

  it('間違ったコード・未登録メール・コード未発行では null', async () => {
    const { deps } = fakeDeps([
      {
        id: 'exhibitor-legacy',
        name: '旧出店者',
        email: 'legacy@example.com',
        accessCodeHash: null,
        lang: 'ja',
        kind: 'shop',
        closed: false,
      },
    ]);
    await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    await expect(
      authenticateExhibitor({ eventId: EVENT_ID, email: EMAIL, code: 'ZZZZZZZZZZ' }, deps),
    ).resolves.toBeNull();
    await expect(
      authenticateExhibitor(
        { eventId: EVENT_ID, email: 'nobody@example.com', code: 'ABCDEFGHJK' },
        deps,
      ),
    ).resolves.toBeNull();
    await expect(
      authenticateExhibitor(
        { eventId: EVENT_ID, email: 'legacy@example.com', code: 'ABCDEFGHJK' },
        deps,
      ),
    ).resolves.toBeNull();
  });
});

describe('authenticateExhibitor（同一メールを2プロジェクトに登録）', () => {
  // プロジェクトをまたいで探さないよう、eventId で絞るフェイク store。
  function eventScopedDeps() {
    const records = new Map<string, FakeRecord>();
    const sent: Array<{ to: string; subject: string; html: string }> = [];
    let nextId = 1;
    const store: ExhibitorAccessDeps['store'] = {
      findByEmail: vi.fn(async (eventId: string, email: string) => {
        for (const [key, record] of records) {
          if (key.startsWith(`${eventId}:`) && record.email === email) {
            return { ...record };
          }
        }
        return null;
      }),
      getById: vi.fn(async (eventId: string, exhibitorId: string) => {
        const record = records.get(`${eventId}:${exhibitorId}`);
        return record ? { ...record } : null;
      }),
      createExhibitor: vi.fn(
        async (
          eventId: string,
          input: {
            name: string;
            email: string;
            lang: 'ja';
            kind: 'shop' | 'advertiser';
          },
        ) => {
          const id = `exhibitor-${nextId++}`;
          records.set(`${eventId}:${id}`, {
            id,
            name: input.name,
            email: input.email,
            accessCodeHash: null,
            lang: input.lang,
            kind: input.kind,
            closed: false,
          });
          return { id };
        },
      ),
      setAccessCodeHash: vi.fn(
        async (eventId: string, exhibitorId: string, encodedHash: string) => {
          const record = records.get(`${eventId}:${exhibitorId}`);
          if (record) record.accessCodeHash = encodedHash;
        },
      ),
      setEmail: vi.fn(async (eventId: string, exhibitorId: string, email: string) => {
        const record = records.get(`${eventId}:${exhibitorId}`);
        if (record) record.email = email;
      }),
    };
    const sendMail = vi.fn(
      async (args: { to: string; subject: string; html: string }) => {
        sent.push(args);
        return { success: true };
      },
    );
    return { deps: { store, sendMail } as ExhibitorAccessDeps, sent };
  }

  it('各プロジェクトでは、そのプロジェクトのコードでだけ、その参加店として入れる', async () => {
    const { deps, sent } = eventScopedDeps();
    const a = await registerExhibitor(
      { eventId: 'event-a', name: 'Aプロジェクトの店', email: EMAIL },
      deps,
    );
    const b = await registerExhibitor(
      { eventId: 'event-b', name: 'Bプロジェクトの店', email: EMAIL },
      deps,
    );
    const codeA = codeFromMail(sent[0].html);
    const codeB = codeFromMail(sent[1].html);
    expect(codeA).not.toBe(codeB);

    await expect(
      authenticateExhibitor({ eventId: 'event-a', email: EMAIL, code: codeA }, deps),
    ).resolves.toMatchObject({ exhibitorId: a.exhibitorId });
    await expect(
      authenticateExhibitor({ eventId: 'event-b', email: EMAIL, code: codeB }, deps),
    ).resolves.toMatchObject({ exhibitorId: b.exhibitorId });
    // 相手プロジェクトのコードでは入れない（セッションが引っ張られない）
    await expect(
      authenticateExhibitor({ eventId: 'event-a', email: EMAIL, code: codeB }, deps),
    ).resolves.toBeNull();
    await expect(
      authenticateExhibitor({ eventId: 'event-b', email: EMAIL, code: codeA }, deps),
    ).resolves.toBeNull();
    // セッション uid もプロジェクトごとに別になる
    expect(exhibitorSessionUid('event-a', a.exhibitorId)).toBe(
      `exhibitor:event-a:${a.exhibitorId}`,
    );
    expect(exhibitorSessionUid('event-b', b.exhibitorId)).toBe(
      `exhibitor:event-b:${b.exhibitorId}`,
    );
  });
});

describe('reissueExhibitorPassword', () => {
  it('再発行すると旧コードが失効し、新コードがメールで届く', async () => {
    const { deps, sent } = fakeDeps();
    const registered = await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    const oldCode = codeFromMail(sent[0].html);

    const result = await reissueExhibitorPassword(
      { eventId: EVENT_ID, exhibitorId: registered.exhibitorId },
      deps,
    );
    expect(result.email).toBe(EMAIL);
    expect(sent).toHaveLength(2);
    const newCode = codeFromMail(sent[1].html);
    expect(newCode).not.toBe(oldCode);
    await expect(
      authenticateExhibitor({ eventId: EVENT_ID, email: EMAIL, code: oldCode }, deps),
    ).resolves.toBeNull();
    await expect(
      authenticateExhibitor({ eventId: EVENT_ID, email: EMAIL, code: newCode }, deps),
    ).resolves.toMatchObject({ exhibitorId: registered.exhibitorId });
  });

  it('メール未登録の旧出店者は、メールを設定して発行できる', async () => {
    const { deps, sent } = fakeDeps([
      {
        id: 'exhibitor-legacy',
        name: '旧出店者',
        email: null,
        accessCodeHash: null,
        lang: 'ja',
        kind: 'shop',
        closed: false,
      },
    ]);
    const result = await reissueExhibitorPassword(
      { eventId: EVENT_ID, exhibitorId: 'exhibitor-legacy', email: 'legacy@example.com' },
      deps,
    );
    expect(result.email).toBe('legacy@example.com');
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('legacy@example.com');
  });

  it('メール未登録でメールも渡されなければ 400', async () => {
    const { deps } = fakeDeps([
      {
        id: 'exhibitor-legacy',
        name: '旧出店者',
        email: null,
        accessCodeHash: null,
        lang: 'ja',
        kind: 'shop',
        closed: false,
      },
    ]);
    await expect(
      reissueExhibitorPassword({ eventId: EVENT_ID, exhibitorId: 'exhibitor-legacy' }, deps),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('存在しない出店者は 404', async () => {
    const { deps } = fakeDeps();
    await expect(
      reissueExhibitorPassword({ eventId: EVENT_ID, exhibitorId: 'nope' }, deps),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('requestExhibitorPasswordReset', () => {
  it('登録済みメールなら再発行して送る', async () => {
    const { deps, sent } = fakeDeps();
    await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    await requestExhibitorPasswordReset({ eventId: EVENT_ID, email: EMAIL }, deps);
    expect(sent).toHaveLength(2);
  });

  it('未登録メール・不正な形式でも例外なく終わり、メールは送らない', async () => {
    const { deps, sent } = fakeDeps();
    await expect(
      requestExhibitorPasswordReset({ eventId: EVENT_ID, email: 'nobody@example.com' }, deps),
    ).resolves.toBeUndefined();
    await expect(
      requestExhibitorPasswordReset({ eventId: EVENT_ID, email: 'broken' }, deps),
    ).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});

describe('parseRegistrationAddress', () => {
  it('必須のときは未入力・空文字をエラーにする', () => {
    expect(parseRegistrationAddress(undefined, true).ok).toBe(false);
    expect(parseRegistrationAddress(null, true).ok).toBe(false);
    expect(parseRegistrationAddress('   ', true).ok).toBe(false);
  });

  it('任意のときは未入力でも空文字で通す', () => {
    expect(parseRegistrationAddress(undefined, false)).toEqual({ ok: true, value: '' });
    expect(parseRegistrationAddress('', false)).toEqual({ ok: true, value: '' });
  });

  it('値は trim して返し、上限文字数を超えたらエラー', () => {
    expect(parseRegistrationAddress('  埼玉県飯能市1-2-3 ', true)).toEqual({
      ok: true,
      value: '埼玉県飯能市1-2-3',
    });
    expect(parseRegistrationAddress('あ'.repeat(121), true).ok).toBe(false);
    expect(parseRegistrationAddress('あ'.repeat(120), true).ok).toBe(true);
  });

  it('文字列でなければ形式エラー', () => {
    expect(parseRegistrationAddress(123, true).ok).toBe(false);
    expect(parseRegistrationAddress({ address: 'x' }, false).ok).toBe(false);
  });
});

describe('registerExhibitor の住所受け渡し', () => {
  it('住所があれば store の作成に渡す（trim 済み）', async () => {
    const { deps, store } = fakeDeps();
    await registerExhibitor(
      {
        eventId: EVENT_ID,
        name: 'テスト出店者',
        email: EMAIL,
        address: '  埼玉県飯能市1-2-3 ',
      },
      deps,
    );
    expect(store.createExhibitor).toHaveBeenCalledWith(
      EVENT_ID,
      expect.objectContaining({ address: '埼玉県飯能市1-2-3' }),
    );
  });

  it('住所が無ければ store へ渡さない', async () => {
    const { deps, store } = fakeDeps();
    await registerExhibitor(
      { eventId: EVENT_ID, name: 'テスト出店者', email: EMAIL },
      deps,
    );
    const call = (store.createExhibitor as ReturnType<typeof vi.fn>).mock
      .calls[0][1] as Record<string, unknown>;
    expect(call).not.toHaveProperty('address');
  });

  it('長すぎる住所は 400 で、作成しない', async () => {
    const { deps, store } = fakeDeps();
    await expect(
      registerExhibitor(
        {
          eventId: EVENT_ID,
          name: 'テスト出店者',
          email: EMAIL,
          address: 'あ'.repeat(121),
        },
        deps,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(store.createExhibitor).not.toHaveBeenCalled();
  });
});
