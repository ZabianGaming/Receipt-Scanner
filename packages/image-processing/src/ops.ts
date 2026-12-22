import type { PreprocessVariant, RasterImage } from './raster.ts';

function mapGray(img: RasterImage, f: (v: number) => number): RasterImage {
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = f(img.data[i]!);
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

function histogram(img: RasterImage): Uint32Array {
  const h = new Uint32Array(256);
  for (let i = 0; i < img.data.length; i += 4) h[img.data[i]!]! += 1;
  return h;
}

/** Rec. 601 luma written to R, G and B; alpha 255. */
export function toGrayscale(img: RasterImage): RasterImage {
  const out = new Uint8ClampedArray(img.data.length);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!);
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/** Linear stretch of a grayscale image so the lowPct..highPct percentiles span 0..255. */
export function stretchContrast(img: RasterImage, opts: { lowPct?: number; highPct?: number } = {}): RasterImage {
  const { lowPct = 1, highPct = 99 } = opts;
  const h = histogram(img);
  const n = img.width * img.height;
  const valueAt = (rank: number) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += h[v]!;
      if (seen > rank) return v;
    }
    return 255;
  };
  const lo = valueAt(Math.floor((lowPct / 100) * (n - 1)));
  const hi = valueAt(Math.ceil((highPct / 100) * (n - 1)));
  if (hi <= lo) return mapGray(img, (v) => v);
  return mapGray(img, (v) => ((v - lo) * 255) / (hi - lo));
}

/** Global Otsu threshold on a grayscale image: output is 0 or 255 only. */
export function binarizeOtsu(img: RasterImage): RasterImage {
  const h = histogram(img);
  const n = img.width * img.height;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * h[v]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += h[t]!;
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * h[t]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return mapGray(img, (v) => (v > threshold ? 255 : 0));
}

export function applyVariant(img: RasterImage, variant: PreprocessVariant): RasterImage {
  switch (variant) {
    case 'none':
      return img;
    case 'gray':
      return toGrayscale(img);
    case 'gray-contrast':
      return stretchContrast(toGrayscale(img));
    case 'otsu':
      return binarizeOtsu(stretchContrast(toGrayscale(img)));
  }
}
