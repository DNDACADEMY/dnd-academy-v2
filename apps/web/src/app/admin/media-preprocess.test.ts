import { describe, expect, it } from 'vitest';

import { computeResizedDimensions, isAnimatedPng, isAnimatedWebp } from './media-preprocess';

describe('media-preprocess', () => {
  it('scales down images exceeding maxDimension while preserving aspect ratio', () => {
    expect(computeResizedDimensions(5760, 3240, 1600)).toEqual({ width: 1600, height: 900, resized: true });
    expect(computeResizedDimensions(1200, 2400, 1600)).toEqual({ width: 800, height: 1600, resized: true });
    expect(computeResizedDimensions(1200, 900, 1600)).toEqual({ width: 1200, height: 900, resized: false });
  });

  it('detects animated WebP via VP8X animation flag', () => {
    const animated = new Uint8Array(24);
    animated.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
    animated[20] = 0x02;
    expect(isAnimatedWebp(animated)).toBe(true);

    const staticVp8x = new Uint8Array(24);
    staticVp8x.set([0x56, 0x50, 0x38, 0x58], 12);
    staticVp8x[20] = 0x00;
    expect(isAnimatedWebp(staticVp8x)).toBe(false);

    const staticVp8l = new Uint8Array(24);
    staticVp8l.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
    expect(isAnimatedWebp(staticVp8l)).toBe(false);
  });

  it('detects animated PNG (APNG) via acTL chunk before IDAT', () => {
    const apng = new ArrayBuffer(32);
    const view = new DataView(apng);
    view.setUint32(8, 0); // chunk length
    view.setUint32(12, 0x6163544c); // acTL
    expect(isAnimatedPng(apng)).toBe(true);

    const png = new ArrayBuffer(32);
    const pngView = new DataView(png);
    pngView.setUint32(8, 0);
    pngView.setUint32(12, 0x49444154); // IDAT
    expect(isAnimatedPng(png)).toBe(false);
  });
});
