// lib/image-optimize.test.ts
// チャットアイコン用の画像最適化: 出力寸法の計算（純粋関数）と、
// 最適化できない環境・形式では元のファイルをそのまま返すこと。
import { describe, expect, it } from 'vitest';
import {
  APP_ICON_IMAGE_MAX_SIZE,
  ICON_IMAGE_MAX_SIZE,
  appIconImageOutputSize,
  iconImageOutputSize,
  optimizeAppIconImage,
  optimizeIconImage,
} from './image-optimize';

describe('iconImageOutputSize（中央の正方形に切り抜いた後の出力寸法）', () => {
  it('短辺が上限を超える場合は上限に落とす', () => {
    expect(iconImageOutputSize(2000, 1000)).toBe(ICON_IMAGE_MAX_SIZE);
    expect(iconImageOutputSize(1000, 2000)).toBe(ICON_IMAGE_MAX_SIZE);
    expect(iconImageOutputSize(300, 300)).toBe(ICON_IMAGE_MAX_SIZE);
  });

  it('短辺が上限以下ならそのままの大きさ', () => {
    expect(iconImageOutputSize(200, 400)).toBe(200);
    expect(iconImageOutputSize(120, 90)).toBe(90);
  });

  it('壊れた寸法は上限に倒す', () => {
    expect(iconImageOutputSize(0, 0)).toBe(ICON_IMAGE_MAX_SIZE);
    expect(iconImageOutputSize(-5, 100)).toBe(ICON_IMAGE_MAX_SIZE);
    expect(iconImageOutputSize(Number.NaN, 100)).toBe(ICON_IMAGE_MAX_SIZE);
  });
});

describe('optimizeIconImage', () => {
  it('GIF はアニメーションを壊さないため元のまま返す', async () => {
    const file = new File(['gif'], 'anim.gif', { type: 'image/gif' });
    await expect(optimizeIconImage(file)).resolves.toBe(file);
  });

  it('画像として読み込めない場合は元のファイルを返す（アップロードは止めない）', async () => {
    const file = new File(['not-an-image'], 'broken.jpg', {
      type: 'image/jpeg',
    });
    const result = await optimizeIconImage(file);
    expect(result).toBeInstanceOf(File);
    // テスト環境では canvas 描画ができないため、元のまま返るのが正
    expect(result).toBe(file);
  });
});

describe('appIconImageOutputSize（ホーム画面アイコン用・上限512px）', () => {
  it('短辺が上限を超える場合は上限に落とす', () => {
    expect(appIconImageOutputSize(2000, 1000)).toBe(APP_ICON_IMAGE_MAX_SIZE);
    expect(appIconImageOutputSize(1024, 1024)).toBe(APP_ICON_IMAGE_MAX_SIZE);
  });

  it('短辺が上限以下ならそのままの大きさ', () => {
    expect(appIconImageOutputSize(400, 900)).toBe(400);
    expect(appIconImageOutputSize(512, 512)).toBe(APP_ICON_IMAGE_MAX_SIZE);
  });

  it('壊れた寸法は上限に倒す', () => {
    expect(appIconImageOutputSize(0, 0)).toBe(APP_ICON_IMAGE_MAX_SIZE);
    expect(appIconImageOutputSize(Number.NaN, 100)).toBe(APP_ICON_IMAGE_MAX_SIZE);
  });
});

describe('optimizeAppIconImage', () => {
  it('GIF は対象外で元のまま返す', async () => {
    const file = new File(['gif'], 'anim.gif', { type: 'image/gif' });
    await expect(optimizeAppIconImage(file)).resolves.toBe(file);
  });

  it('画像として読み込めない場合は元のファイルを返す（アップロードは止めない）', async () => {
    const file = new File(['not-an-image'], 'broken.png', {
      type: 'image/png',
    });
    const result = await optimizeAppIconImage(file);
    expect(result).toBeInstanceOf(File);
    expect(result).toBe(file);
  });
});
