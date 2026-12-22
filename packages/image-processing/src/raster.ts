/** RGBA pixels, row-major, 4 bytes per pixel. */
export interface RasterImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type PreprocessVariant = 'none' | 'gray' | 'gray-contrast' | 'otsu';
export const PREPROCESS_VARIANTS: PreprocessVariant[] = ['none', 'gray', 'gray-contrast', 'otsu'];
