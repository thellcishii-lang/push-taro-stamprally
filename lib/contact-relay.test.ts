// lib/contact-relay.test.ts
// お問い合わせ中継の検証・宛先解決・メール組み立て・中継本体を検証する。
// 送信・データ取得は依存注入で差し替える（実 Firestore / 実メールには触れない）。
import { describe, expect, it, vi } from 'vitest';
import {
  buildContactRelayMail,
  relayContactMessage,
  resolveContactDestination,
  validateContactRelayInput,
  type ContactRelayDeps,
  type ContactRelayInput,
} from './contact-relay';
import type { EventConfig } from './event';

const validBody = {
  eventId: 'event-1',
  replyTo: 'visitor@example.com',
  subject: '開催日について',
  body: '来週の開催日を教えてください。',
};

describe('validateContactRelayInput', () => {
  it('最小構成で通し、任意項目は null に正規化する', () => {
    const result = validateContactRelayInput(validBody);
    expect(result).toEqual({
      ok: true,
      input: {
        eventId: 'event-1',
        visitorName: null,
        replyTo: 'visitor@example.com',
        subject: '開催日について',
        body: '来週の開催日を教えてください。',
        siteName: null,
      },
    });
  });

  it('任意項目（名前・サイト名）を受け取り、前後の空白を落とす', () => {
    const result = validateContactRelayInput({
      ...validBody,
      visitorName: ' 山田太郎 ',
      siteName: ' 森里村ウォーキングラリー ',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input.visitorName).toBe('山田太郎');
      expect(result.input.siteName).toBe('森里村ウォーキングラリー');
    }
  });

  it('オブジェクトでなければ弾く', () => {
    expect(validateContactRelayInput(null).ok).toBe(false);
    expect(validateContactRelayInput('text').ok).toBe(false);
    expect(validateContactRelayInput([1, 2]).ok).toBe(false);
  });

  it('eventId が無ければ弾く', () => {
    const { eventId: _omit, ...rest } = validBody;
    expect(validateContactRelayInput(rest).ok).toBe(false);
    expect(validateContactRelayInput({ ...validBody, eventId: ' ' }).ok).toBe(false);
  });

  it('replyTo が無い・形式が不正なら弾く', () => {
    const { replyTo: _omit, ...rest } = validBody;
    expect(validateContactRelayInput(rest).ok).toBe(false);
    expect(validateContactRelayInput({ ...validBody, replyTo: 'not-an-email' }).ok).toBe(
      false,
    );
    expect(validateContactRelayInput({ ...validBody, replyTo: 'a@b' }).ok).toBe(false);
  });

  it('subject が無い・100文字を超えると弾く', () => {
    expect(validateContactRelayInput({ ...validBody, subject: '' }).ok).toBe(false);
    expect(validateContactRelayInput({ ...validBody, subject: 'あ'.repeat(100) }).ok).toBe(
      true,
    );
    expect(validateContactRelayInput({ ...validBody, subject: 'あ'.repeat(101) }).ok).toBe(
      false,
    );
  });

  it('body が無い・5000文字を超えると弾く', () => {
    expect(validateContactRelayInput({ ...validBody, body: ' ' }).ok).toBe(false);
    expect(validateContactRelayInput({ ...validBody, body: 'あ'.repeat(5000) }).ok).toBe(
      true,
    );
    expect(validateContactRelayInput({ ...validBody, body: 'あ'.repeat(5001) }).ok).toBe(
      false,
    );
  });

  it('visitorName が50文字・siteName が100文字を超えると弾く', () => {
    expect(
      validateContactRelayInput({ ...validBody, visitorName: 'あ'.repeat(51) }).ok,
    ).toBe(false);
    expect(
      validateContactRelayInput({ ...validBody, siteName: 'あ'.repeat(101) }).ok,
    ).toBe(false);
  });
});

function eventWith(tokushoEmail: string | null): EventConfig {
  return {
    id: 'event-1',
    name: '森里村ウォーキングラリー',
    ownerUid: 'owner-1',
    siteLegalTokusho:
      tokushoEmail === null
        ? null
        : {
            businessName: '森里村ウォーキングラリー実行委員会',
            representativeName: '山田太郎',
            address: '埼玉県飯能市',
            phone: '042-000-0000',
            email: tokushoEmail,
            additionalNote: null,
          },
  } as EventConfig;
}

describe('resolveContactDestination', () => {
  it('特商法メールアドレスがあればそれを返す', () => {
    expect(resolveContactDestination(eventWith('tokusho@example.com'))).toBe(
      'tokusho@example.com',
    );
  });

  it('特商法が未設定なら null（アカウントメールに倒す合図）', () => {
    expect(resolveContactDestination(eventWith(null))).toBeNull();
  });
});

const input: ContactRelayInput = {
  eventId: 'event-1',
  visitorName: '訪問者',
  replyTo: 'visitor@example.com',
  subject: '開催日について',
  body: '1行目\n2行目<script>alert(1)</script>',
  siteName: null,
};

describe('buildContactRelayMail', () => {
  it('件名にプロジェクト名の識別プレフィックスが付く', () => {
    const mail = buildContactRelayMail({
      eventName: '森里村ウォーキングラリー',
      input,
    });
    expect(mail.subject).toBe('森里村ウォーキングラリー：開催日について');
  });

  it('本文に名前・返信先・本文が入り、HTML はエスケープされ改行は <br /> になる', () => {
    const mail = buildContactRelayMail({
      eventName: '森里村ウォーキングラリー',
      input,
    });
    expect(mail.html).toContain('訪問者');
    expect(mail.html).toContain('visitor@example.com');
    expect(mail.html).toContain('1行目<br />2行目');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });
});

describe('relayContactMessage', () => {
  function makeDeps(overrides: Partial<ContactRelayDeps> = {}): ContactRelayDeps {
    return {
      getEvent: vi.fn().mockResolvedValue(eventWith('tokusho@example.com')),
      getAccountEmail: vi.fn().mockResolvedValue('account@example.com'),
      sendMail: vi.fn().mockResolvedValue({ success: true }),
      ...overrides,
    };
  }

  it('プロジェクトが無ければ 404 で送らない', async () => {
    const deps = makeDeps({ getEvent: vi.fn().mockResolvedValue(null) });
    const result = await relayContactMessage(input, deps);
    expect(result).toEqual({
      ok: false,
      status: 404,
      error: 'プロジェクトが見つかりません',
    });
    expect(deps.sendMail).not.toHaveBeenCalled();
  });

  it('特商法メールアドレスを優先し、アカウントメールは引かない', async () => {
    const deps = makeDeps();
    const result = await relayContactMessage(input, deps);
    expect(result).toEqual({ ok: true });
    expect(deps.getAccountEmail).not.toHaveBeenCalled();
    expect(deps.sendMail).toHaveBeenCalledTimes(1);
    const args = (deps.sendMail as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(args.to).toBe('tokusho@example.com');
    expect(args.replyTo).toBe('visitor@example.com');
    expect(args.subject).toContain('森里村ウォーキングラリー');
  });

  it('特商法が未設定ならアカウントメールアドレスに送る', async () => {
    const deps = makeDeps({
      getEvent: vi.fn().mockResolvedValue(eventWith(null)),
    });
    const result = await relayContactMessage(input, deps);
    expect(result).toEqual({ ok: true });
    expect(deps.getAccountEmail).toHaveBeenCalledWith('owner-1');
    const args = (deps.sendMail as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(args.to).toBe('account@example.com');
    expect(args.replyTo).toBe('visitor@example.com');
  });

  it('宛先がどちらも取れなければ 502 で送らない', async () => {
    const deps = makeDeps({
      getEvent: vi.fn().mockResolvedValue(eventWith(null)),
      getAccountEmail: vi.fn().mockResolvedValue(null),
    });
    const result = await relayContactMessage(input, deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(502);
    expect(deps.sendMail).not.toHaveBeenCalled();
  });

  it('メール送信が失敗したら 502 を返す', async () => {
    const deps = makeDeps({
      sendMail: vi.fn().mockResolvedValue({ success: false, error: 'SMTP エラー' }),
    });
    const result = await relayContactMessage(input, deps);
    expect(result).toEqual({ ok: false, status: 502, error: 'SMTP エラー' });
  });
});
