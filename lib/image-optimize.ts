// lib/image-optimize.ts
// チャットアイコン用の画像最適化（クライアント側）。
// 大きな写真をそのまま送ると通信も保存も重いので、アップロード前に
// 端末の中で縮小・再エンコードして、アイコン表示に十分な大きさ
// （一辺 256px の正方形・JPEG）に落とす。
// 最適化に失敗した場合（古い端末・未対応形式など）は元のファイルを
// そのまま返す。呼び出し側は戻り値をそのままアップロードすればよい。
// このモジュールはブラウザ API だけに触り、サーバー用モジュールは
// 一切 import しない（クライアント部品から使うため）。

/** アイコン画像の一辺の上限（px）。丸く小さく出す用途には十分な大きさ。 */
export const ICON_IMAGE_MAX_SIZE = 256;
/** 再エンコード時の JPEG 品質。 */
export const ICON_IMAGE_QUALITY = 0.85;
/**
 * これ以下なら最適化しなくても十分軽いとみなす目安（バイト数）。
 * ただし寸法が大きい場合はこの限りではない（判定は呼び出し側でなく
 * optimizeIconImage の中で寸法も見て行う）。
 */
export const ICON_IMAGE_SKIP_BYTES = 200 * 1024;

/**
 * 元の寸法から、中央の正方形に切り抜いたあとの出力寸法を計算する
 * （純粋関数・テスト対象）。切り抜きは描画側で行い、ここは
 * 「切り抜き後の正方形の一辺 → 出力の一辺」だけを決める。
 * 元が上限以下ならそのままの大きさを返す。
 */
export function iconImageOutputSize(
  sourceWidth: number,
  sourceHeight: number,
): number {
  const side = Math.min(sourceWidth, sourceHeight);
  if (!Number.isFinite(side) || side <= 0) return ICON_IMAGE_MAX_SIZE;
  return Math.min(Math.floor(side), ICON_IMAGE_MAX_SIZE);
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image load failed'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * アイコン用に画像を最適化する。中央を正方形に切り抜き、一辺
 * 256px 以下に縮小して JPEG で再エンコードした File を返す。
 * - すでに小さく軽い画像は元のまま返す。
 * - GIF はアニメーションを壊すので対象外（元のまま返す）。
 * - 失敗したら元のファイルを返す（アップロード自体は止めない）。
 */
export async function optimizeIconImage(file: File): Promise<File> {
  try {
    if (file.type === 'image/gif') return file;
    if (typeof document === 'undefined') return file;
    const img = await loadImageElement(file);
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) return file;
    const outSide = iconImageOutputSize(width, height);
    if (
      outSide === Math.min(width, height) &&
      file.size <= ICON_IMAGE_SKIP_BYTES &&
      file.type === 'image/jpeg'
    ) {
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = outSide;
    canvas.height = outSide;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // 中央の正方形を切り抜いて描く
    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, outSide, outSide);
    const blob = await canvasToBlob(canvas, 'image/jpeg', ICON_IMAGE_QUALITY);
    if (!blob) return file;
    // 最適化で逆に重くなった場合は元のファイルを優先する
    if (blob.size >= file.size && file.size <= ICON_IMAGE_SKIP_BYTES) {
      return file;
    }
    const name = file.name.replace(/\.[^.]+$/, '') || 'icon';
    return new File([blob], `${name}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

// ─── ホーム画面アイコン用（イベントの appIconUrl） ───
// チャットアイコン（256px・JPEG）とは別に、ホーム画面追加用の
// アイコンは manifest / apple-touch-icon が大きめの PNG を求めるため、
// 一辺 512px の正方形・PNG で再エンコードする。作法（中央切り抜き・
// 失敗時は元のまま返す）はチャットアイコンと同じ。

/** ホーム画面アイコン画像の一辺の上限（px）。manifest の 512 指定に合わせる。 */
export const APP_ICON_IMAGE_MAX_SIZE = 512;

/**
 * 元の寸法から、中央の正方形に切り抜いたあとの出力寸法を計算する
 * （純粋関数・テスト対象）。iconImageOutputSize と同じ規則で、
 * 上限だけホーム画面アイコン用（512px）になる。
 */
export function appIconImageOutputSize(
  sourceWidth: number,
  sourceHeight: number,
): number {
  const side = Math.min(sourceWidth, sourceHeight);
  if (!Number.isFinite(side) || side <= 0) return APP_ICON_IMAGE_MAX_SIZE;
  return Math.min(Math.floor(side), APP_ICON_IMAGE_MAX_SIZE);
}

/**
 * ホーム画面アイコン用に画像を最適化する。中央を正方形に切り抜き、
 * 一辺 512px 以下に縮小して PNG で再エンコードした File を返す。
 * - すでに条件を満たす PNG（正方形・一辺 512px 以下で軽い）は元のまま返す。
 * - GIF は対象外（元のまま返す）。
 * - 失敗したら元のファイルを返す（アップロード自体は止めない）。
 */
export async function optimizeAppIconImage(file: File): Promise<File> {
  try {
    if (file.type === 'image/gif') return file;
    if (typeof document === 'undefined') return file;
    const img = await loadImageElement(file);
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) return file;
    const outSide = appIconImageOutputSize(width, height);
    if (
      width === height &&
      outSide === width &&
      file.size <= ICON_IMAGE_SKIP_BYTES &&
      file.type === 'image/png'
    ) {
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = outSide;
    canvas.height = outSide;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // 中央の正方形を切り抜いて描く
    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, outSide, outSide);
    const blob = await canvasToBlob(canvas, 'image/png');
    if (!blob) return file;
    // 最適化で逆に重くなった場合は元のファイルを優先する
    if (blob.size >= file.size && file.size <= ICON_IMAGE_SKIP_BYTES) {
      return file;
    }
    const name = file.name.replace(/\.[^.]+$/, '') || 'app-icon';
    return new File([blob], `${name}.png`, { type: 'image/png' });
  } catch {
    return file;
  }
}
