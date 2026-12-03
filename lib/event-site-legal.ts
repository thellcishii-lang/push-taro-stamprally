// lib/event-site-legal.ts
// 特設サイト（ポータル）の法務ページまわりの純粋ロジック。
//
// 主催者は特設サイト編集画面の「法務ページ」で、利用規約・
// プライバシーポリシー・FAQ・特定商取引法に基づく表記を項目ごとに
// 編集する。保存先はプロジェクトドキュメントのトップレベル項目
// （siteLegalTermsText / siteLegalPrivacyText / siteLegalFaqItems /
// siteLegalTokusho）で、未設定（null）の項目は本家が持つデフォルトで
// 表示される（本家へは /api/events/{eventId}/public の siteLegal として
// そのまま渡す。null = 本家デフォルトを使う、が契約）。
//
// 編集画面にはこのファイルのデフォルト文を初期値として出し、
// 「現在はデフォルトのままです。内容に相違ないか確認してください」と
// 案内する。主催者が保存した時点でその文面が正になる。
// 特商法は主催者名義の表記で、電話番号は必須（無いと保存できない）。

/** FAQ の1件（質問と回答）。 */
export interface SiteLegalFaqItem {
  q: string;
  a: string;
}

/**
 * 特定商取引法に基づく表記（主催者名義）。
 * additionalNote は販売価格・支払方法などの追記で、無ければ null。
 */
export interface SiteLegalTokusho {
  businessName: string;
  representativeName: string;
  address: string;
  phone: string;
  email: string;
  additionalNote: string | null;
}

/** 本家へ渡す法務ページ一式（/public の siteLegal の形）。 */
export interface SiteLegal {
  termsText: string | null;
  privacyText: string | null;
  faqItems: SiteLegalFaqItem[] | null;
  tokusho: SiteLegalTokusho | null;
}

export const MAX_LEGAL_TERMS_LENGTH = 20000;
export const MAX_LEGAL_PRIVACY_LENGTH = 20000;
export const MAX_LEGAL_FAQ_ITEMS = 20;
export const MAX_LEGAL_FAQ_QUESTION_LENGTH = 200;
export const MAX_LEGAL_FAQ_ANSWER_LENGTH = 2000;
export const MAX_LEGAL_TOKUSHO_BUSINESS_NAME_LENGTH = 100;
export const MAX_LEGAL_TOKUSHO_REPRESENTATIVE_LENGTH = 100;
export const MAX_LEGAL_TOKUSHO_ADDRESS_LENGTH = 300;
export const MAX_LEGAL_TOKUSHO_PHONE_LENGTH = 30;
export const MAX_LEGAL_TOKUSHO_EMAIL_LENGTH = 200;
export const MAX_LEGAL_TOKUSHO_NOTE_LENGTH = 2000;

/** 利用規約のデフォルト文（編集画面の初期値。文面は要確認）。 */
export const DEFAULT_SITE_LEGAL_TERMS_TEXT = `この利用規約は、本スタンプラリーの特設サイトおよび参加者向け画面（以下「本サービス」）の利用条件を定めるものです。参加者は、本規約に同意のうえ本サービスを利用するものとします。

第1条（本サービスについて）
本サービスは、主催者が運営するスタンプラリーの案内・参加登録・スタンプの記録・クーポンや特典の受け取りのために提供されます。参加は無料です。

第2条（参加登録）
1. 参加登録は、電話番号を登録せず、端末認証で行います。
2. 参加者は、年代・性別などの項目を任意で登録できます（未回答のままでも参加できます）。

第3条（スタンプ・クーポン・特典）
1. スタンプは、チェックポイントや参加店で所定の方法により付与されます。
2. クーポンや特典の内容・利用条件・有効期限は、発行する主催者・参加店の案内によります。
3. クーポンや特典の換金・譲渡・転売はできません。

第4条（禁止事項）
参加者は、次に掲げる行為をしてはなりません。
・不正な方法でスタンプやクーポンを取得する行為
・他の参加者や参加店、第三者に迷惑をかける行為
・本サービスの運営を妨げる行為
・法令や公序良俗に反する行為

第5条（投稿について）
レビューや投稿を行う場合、内容についての責任は投稿した参加者が負います。主催者は、公序良俗に反する投稿などを表示しないことがあります。

第6条（データの取り扱いと消去）
個人情報の取り扱いは、プライバシーポリシーによります。プロジェクトの終了時には、参加者のデータは終了処理により消去されます（特設サイトの記録ページなど、公開情報として残るものを除きます）。

第7条（免責）
主催者は、天災・通信障害などやむを得ない事情により、本サービスの内容を変更し、または提供を中断・終了することがあります。これにより参加者に生じた損害について、主催者は故意または重大な過失がある場合を除き責任を負いません。

第8条（規約の変更）
主催者は、必要に応じて本規約を変更することがあります。変更後の規約は、本サービス上に表示した時点から効力を持ちます。`;

/** プライバシーポリシーのデフォルト文（編集画面の初期値。文面は要確認）。 */
export const DEFAULT_SITE_LEGAL_PRIVACY_TEXT = `このプライバシーポリシーは、本スタンプラリーにおける参加者の情報の取り扱いを定めるものです。

1. 取得する情報
・端末認証のための識別情報（電話番号は取得しません）
・スタンプの取得履歴、クーポン・特典の取得と利用の履歴
・任意で登録いただく年代・性別などの項目（未回答でも参加できます）
・レビューや投稿の内容
・プッシュ通知の配信に必要な購読情報
位置情報を使う確認を行う場合も、判定はお使いの端末の中で行い、位置そのものをサーバーへ送ることはありません。

2. 利用目的
・スタンプラリーの運営（スタンプの記録、特典・クーポンの発行と確認）
・お知らせのプッシュ通知の配信
・参加状況の集計と、主催者による報告書の作成（年代・性別の分布など。個人を特定する形では出しません）

3. 第三者への提供
取得した情報を、法令に基づく場合を除き、本人の同意なく第三者へ提供することはありません。

4. 主催者による閲覧
主催者は、運営のために参加状況の統計や履歴を確認します。電話番号は取得していないため、主催者が電話番号を目にすることはありません。

5. 保存期間と消去
参加者のデータは、プロジェクトの終了処理の際に消去されます。特設サイトは終了後も記録として残ることがありますが、個人を特定する情報は含みません。

6. お問い合わせ
情報の取り扱いに関するお問い合わせは、主催者までご連絡ください。`;

/** FAQ のデフォルト一式（編集画面の初期値。文面は要確認）。 */
export const DEFAULT_SITE_LEGAL_FAQ_ITEMS: SiteLegalFaqItem[] = [
  {
    q: '参加に費用はかかりますか？',
    a: '参加は無料です。登録も無料で、電話番号の登録も不要です。',
  },
  {
    q: 'どうやって参加しますか？',
    a: '特設サイトや会場の案内から参加登録をしてください。登録は端末認証で行うため、電話番号の入力はいりません。',
  },
  {
    q: 'スタンプはどうやって押しますか？',
    a: 'チェックポイントや参加店で、お店の方が読み取る方法と、案内板などのQRコードを自分のスマホで読み取る方法があります。場所ごとの案内にしたがってください。',
  },
  {
    q: 'クーポンや特典はどうやって使いますか？',
    a: '取得したクーポンは、自分の画面から表示してお店で見せてください。達成特典は、案内された受付などでお渡しします。',
  },
  {
    q: 'プッシュ通知を止めたい',
    a: '自分の画面（登録したお店やプロジェクトの一覧）から、通知のオン・オフを切り替えられます。オフにすると、そのプロジェクトからの通知は届かなくなります。',
  },
  {
    q: '登録した情報はどうなりますか？',
    a: '電話番号などの個人情報は取得していません。参加データはプロジェクトの終了時に消去されます。詳しくはプライバシーポリシーをご覧ください。',
  },
];

function normalizeLegalText(
  input: unknown,
  maxLength: number,
  label: string,
): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') {
    throw new Error(`${label}の形式が不正です`);
  }
  const value = input.trim();
  if (!value) return null;
  if (value.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return value;
}

function parseLegalText(
  value: unknown,
  maxLength: number,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

/** 保存時検証: 利用規約。未指定・空は null（デフォルト表示に戻す）。 */
export function normalizeLegalTermsText(input: unknown): string | null {
  return normalizeLegalText(input, MAX_LEGAL_TERMS_LENGTH, '利用規約');
}

/** 読み取り用: 利用規約。文字列でなければ null に倒す。 */
export function parseLegalTermsText(value: unknown): string | null {
  return parseLegalText(value, MAX_LEGAL_TERMS_LENGTH);
}

/** 保存時検証: プライバシーポリシー。未指定・空は null（デフォルト表示に戻す）。 */
export function normalizeLegalPrivacyText(input: unknown): string | null {
  return normalizeLegalText(input, MAX_LEGAL_PRIVACY_LENGTH, 'プライバシーポリシー');
}

/** 読み取り用: プライバシーポリシー。文字列でなければ null に倒す。 */
export function parseLegalPrivacyText(value: unknown): string | null {
  return parseLegalText(value, MAX_LEGAL_PRIVACY_LENGTH);
}

function readFaqFields(item: unknown): { q: string; a: string } | null {
  if (typeof item !== 'object' || item === null) return null;
  const record = item as Record<string, unknown>;
  const q = record.q === undefined ? '' : record.q;
  const a = record.a === undefined ? '' : record.a;
  if (typeof q !== 'string' || typeof a !== 'string') return null;
  return { q: q.trim(), a: a.trim() };
}

/**
 * 保存時検証: FAQ。
 * - 未指定は null（デフォルト表示）
 * - 両方空の行は黙って捨てる（編集画面の空行をそのまま送れるように）
 * - 片方だけ入力された行はエラー
 * - 実質の件数が 0 件なら null（デフォルト表示に戻す）
 */
export function normalizeLegalFaqItems(
  input: unknown,
): SiteLegalFaqItem[] | null {
  if (input === undefined || input === null) return null;
  if (!Array.isArray(input)) throw new Error('よくある質問の形式が不正です');
  const items: SiteLegalFaqItem[] = [];
  for (const item of input) {
    const fields = readFaqFields(item);
    if (!fields) throw new Error('よくある質問の形式が不正です');
    if (!fields.q && !fields.a) continue;
    if (!fields.q || !fields.a) {
      throw new Error('よくある質問の質問と回答は両方入力してください');
    }
    if (fields.q.length > MAX_LEGAL_FAQ_QUESTION_LENGTH) {
      throw new Error(
        `よくある質問の質問は${MAX_LEGAL_FAQ_QUESTION_LENGTH}文字までです`,
      );
    }
    if (fields.a.length > MAX_LEGAL_FAQ_ANSWER_LENGTH) {
      throw new Error(
        `よくある質問の回答は${MAX_LEGAL_FAQ_ANSWER_LENGTH}文字までです`,
      );
    }
    items.push(fields);
  }
  if (items.length > MAX_LEGAL_FAQ_ITEMS) {
    throw new Error(`よくある質問は最大${MAX_LEGAL_FAQ_ITEMS}件までです`);
  }
  return items.length > 0 ? items : null;
}

/** 読み取り用: FAQ。不正な行は捨て、上限で切り、実質 0 件なら null。 */
export function parseLegalFaqItems(value: unknown): SiteLegalFaqItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: SiteLegalFaqItem[] = [];
  for (const item of value) {
    const fields = readFaqFields(item);
    if (fields && fields.q && fields.a) {
      items.push({
        q: fields.q.slice(0, MAX_LEGAL_FAQ_QUESTION_LENGTH),
        a: fields.a.slice(0, MAX_LEGAL_FAQ_ANSWER_LENGTH),
      });
      if (items.length >= MAX_LEGAL_FAQ_ITEMS) break;
    }
  }
  return items.length > 0 ? items : null;
}

function requireTokushoField(
  value: string | null,
  maxLength: number,
  label: string,
  requiredMessage?: string,
): string {
  if (value === null || value === '') {
    throw new Error(requiredMessage ?? `${label}を入力してください`);
  }
  if (value.length > maxLength) {
    throw new Error(`${label}は${maxLength}文字までです`);
  }
  return value;
}

/**
 * 保存時検証: 特商法表記。
 * 事業者名・責任者・所在地・電話番号・メールアドレスは必須。
 * とくに電話番号は、無ければ表記として成立しないため必ず求める。
 * 追記（additionalNote）は任意で、空なら null。
 * 未指定（null）は未設定（公開側は表記なし）に戻す。
 */
export function normalizeLegalTokusho(input: unknown): SiteLegalTokusho | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('特定商取引法に基づく表記の形式が不正です');
  }
  const record = input as Record<string, unknown>;
  const raw: Record<string, string | null> = {};
  for (const key of [
    'businessName',
    'representativeName',
    'address',
    'phone',
    'email',
    'additionalNote',
  ]) {
    const value = record[key];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      throw new Error('特定商取引法に基づく表記の形式が不正です');
    }
    raw[key] = typeof value === 'string' ? value.trim() : null;
  }
  const businessName = requireTokushoField(
    raw.businessName,
    MAX_LEGAL_TOKUSHO_BUSINESS_NAME_LENGTH,
    '事業者名',
  );
  const representativeName = requireTokushoField(
    raw.representativeName,
    MAX_LEGAL_TOKUSHO_REPRESENTATIVE_LENGTH,
    '運営責任者',
  );
  const address = requireTokushoField(
    raw.address,
    MAX_LEGAL_TOKUSHO_ADDRESS_LENGTH,
    '所在地',
  );
  const phone = requireTokushoField(
    raw.phone,
    MAX_LEGAL_TOKUSHO_PHONE_LENGTH,
    '電話番号',
    '電話番号は必ずご記入下さい',
  );
  const email = requireTokushoField(
    raw.email,
    MAX_LEGAL_TOKUSHO_EMAIL_LENGTH,
    'メールアドレス',
  );
  let additionalNote: string | null = null;
  if (raw.additionalNote) {
    if (raw.additionalNote.length > MAX_LEGAL_TOKUSHO_NOTE_LENGTH) {
      throw new Error(`追記は${MAX_LEGAL_TOKUSHO_NOTE_LENGTH}文字までです`);
    }
    additionalNote = raw.additionalNote;
  }
  return { businessName, representativeName, address, phone, email, additionalNote };
}

/**
 * 読み取り用: 特商法表記。必須項目が欠けた保存値は公開しない
 * （不完全な表記を出さないため null に倒す）。追記は空なら null。
 */
export function parseLegalTokusho(value: unknown): SiteLegalTokusho | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const read = (key: string): string | null => {
    const v = record[key];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  const businessName = read('businessName');
  const representativeName = read('representativeName');
  const address = read('address');
  const phone = read('phone');
  const email = read('email');
  if (!businessName || !representativeName || !address || !phone || !email) {
    return null;
  }
  const note = read('additionalNote');
  return {
    businessName: businessName.slice(0, MAX_LEGAL_TOKUSHO_BUSINESS_NAME_LENGTH),
    representativeName: representativeName.slice(
      0,
      MAX_LEGAL_TOKUSHO_REPRESENTATIVE_LENGTH,
    ),
    address: address.slice(0, MAX_LEGAL_TOKUSHO_ADDRESS_LENGTH),
    phone: phone.slice(0, MAX_LEGAL_TOKUSHO_PHONE_LENGTH),
    email: email.slice(0, MAX_LEGAL_TOKUSHO_EMAIL_LENGTH),
    additionalNote: note ? note.slice(0, MAX_LEGAL_TOKUSHO_NOTE_LENGTH) : null,
  };
}

/** プロジェクトの保存値から、本家へ渡す siteLegal を組み立てる。 */
export function buildSiteLegal(source: {
  siteLegalTermsText: string | null;
  siteLegalPrivacyText: string | null;
  siteLegalFaqItems: SiteLegalFaqItem[] | null;
  siteLegalTokusho: SiteLegalTokusho | null;
}): SiteLegal {
  return {
    termsText: source.siteLegalTermsText,
    privacyText: source.siteLegalPrivacyText,
    faqItems: source.siteLegalFaqItems,
    tokusho: source.siteLegalTokusho,
  };
}
