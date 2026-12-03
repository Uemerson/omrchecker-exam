/**
 * Ported from src/processors/builtins.py.
 */
import type { Mat } from "../../types";
import { IMAGE_PROCESSING } from "../../config/defaults";
import { ImagePreprocessor, ProcessorContext } from "./base";

export class Levels extends ImagePreprocessor {
  private gamma: any;

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    const opts = this.options;
    const outputLevel = (value: number, low: number, high: number, gamma: number) => {
      if (value <= low) return 0;
      if (value >= high) return 255;
      const invGamma = 1.0 / gamma;
      return Math.pow((value - low) / (high - low), invGamma) * 255;
    };
    const low = Math.trunc(255 * (opts.low ?? 0));
    const high = Math.trunc(255 * (opts.high ?? 1));
    const gamma = opts.gamma ?? 1.0;
    const table = new Uint8Array(256);
    for (let i = 0; i < 256; i++) table[i] = Math.round(outputLevel(i, low, high, gamma));
    this.gamma = this.cv.matFromArray(1, 256, this.cv.CV_8UC1, Array.from(table));
  }

  applyFilter(image: Mat): Mat {
    const dst = new this.cv.Mat();
    this.cv.LUT(image, this.gamma, dst);
    return dst;
  }
}

export class MedianBlur extends ImagePreprocessor {
  private kSize: number;

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    this.kSize = parseInt(this.options.kSize ?? IMAGE_PROCESSING.DEFAULT_MEDIAN_BLUR_KERNEL_SIZE, 10);
  }

  applyFilter(image: Mat): Mat {
    const dst = new this.cv.Mat();
    this.cv.medianBlur(image, dst, this.kSize);
    return dst;
  }
}

export class GaussianBlur extends ImagePreprocessor {
  private kSize: [number, number];
  private sigmaX: number;

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    const size = this.options.kSize ?? IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_PARAMS.kernel_size;
    this.kSize = [parseInt(size[0], 10), parseInt(size[1], 10)];
    this.sigmaX = parseInt(this.options.sigmaX ?? IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_PARAMS.sigma_x, 10);
  }

  applyFilter(image: Mat): Mat {
    const dst = new this.cv.Mat();
    this.cv.GaussianBlur(image, dst, new this.cv.Size(this.kSize[0], this.kSize[1]), this.sigmaX);
    return dst;
  }
}
