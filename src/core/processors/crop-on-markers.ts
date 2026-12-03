/**
 * Ported from src/processors/CropOnMarkers.py.
 * Finds the four corner markers by template matching, then warps the sheet.
 */
import type { Mat } from "../../types";
import { IMAGE_PROCESSING } from "../../config/defaults";
import { ImageUtils } from "../../utils/image-utils";
import { ImagePreprocessor, ProcessorContext } from "./base";

function argMaxFirst(res: Mat): [number, number] {
  const data: Float32Array = res.data32F;
  let max = -Infinity;
  let idx = 0;
  for (let i = 0; i < data.length; i++) {
    if (data[i] > max) {
      max = data[i];
      idx = i;
    }
  }
  return [Math.floor(idx / res.cols), idx % res.cols];
}

export class CropOnMarkers extends ImagePreprocessor {
  readonly markerPath: string;
  readonly thresholdCircles: number[] = [];
  private minMatchingThreshold: number;
  private maxMatchingVariation: number;
  private markerRescaleRange: [number, number];
  private markerRescaleSteps: number;
  private applyErodeSubtract: boolean;
  private marker: Mat;

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    this.markerPath = (this.options.relativePath as string) ?? "omr_marker.jpg";
    this.minMatchingThreshold = this.options.min_matching_threshold ?? 0.3;
    this.maxMatchingVariation = this.options.max_matching_variation ?? 0.41;
    const range = this.options.marker_rescale_range ?? [35, 100];
    this.markerRescaleRange = [parseInt(range[0], 10), parseInt(range[1], 10)];
    this.markerRescaleSteps = parseInt(this.options.marker_rescale_steps ?? 10, 10);
    this.applyErodeSubtract = this.options.apply_erode_subtract ?? true;
    this.marker = this.loadMarker();
  }

  excludeFiles(): string[] {
    return [this.markerPath];
  }

  private loadMarker(): Mat {
    const cv = this.cv;
    const fromAssets = this.ctx.assets?.get(this.markerPath);
    if (!fromAssets) {
      throw new Error(
        `Marker not found for path '${this.markerPath}'. Provide it through the asset resolver.`,
      );
    }
    let marker = fromAssets.clone();

    if (this.options.sheetToMarkerWidthRatio !== undefined) {
      const ratio = parseInt(this.options.sheetToMarkerWidthRatio, 10);
      const resized = ImageUtils.resizeUtil(
        cv,
        marker,
        this.tuningConfig.dimensions.processing_width / ratio,
      );
      marker.delete();
      marker = resized;
    }

    const blurred = new cv.Mat();
    cv.GaussianBlur(
      marker,
      blurred,
      new cv.Size(
        IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_PARAMS_MARKER.kernel_size[0],
        IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_PARAMS_MARKER.kernel_size[1],
      ),
      IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_PARAMS_MARKER.sigma_x,
    );
    marker.delete();

    const normalized = ImageUtils.normalizeUtil(
      cv,
      blurred,
      IMAGE_PROCESSING.DEFAULT_NORMALIZE_PARAMS.alpha,
      IMAGE_PROCESSING.DEFAULT_NORMALIZE_PARAMS.beta,
    );
    blurred.delete();
    marker = normalized;

    if (this.applyErodeSubtract) {
      const kernel = cv.matFromArray(5, 5, cv.CV_8UC1, new Array(25).fill(1));
      const eroded = new cv.Mat();
      cv.erode(
        marker,
        eroded,
        kernel,
        new cv.Point(-1, -1),
        IMAGE_PROCESSING.EROSION_PARAMS.iterations,
      );
      cv.subtract(marker, eroded, marker);
      eroded.delete();
      kernel.delete();
    }

    return marker;
  }

  private getBestMatch(imageErodedSub: Mat): { bestScale: number | null; allMaxT: number } {
    const cv = this.cv;
    const descentPerStep = Math.floor(
      (this.markerRescaleRange[1] - this.markerRescaleRange[0]) / this.markerRescaleSteps,
    );
    let bestScale: number | null = null;
    let allMaxT = 0;

    for (
      let r0 = this.markerRescaleRange[1];
      r0 > this.markerRescaleRange[0];
      r0 -= descentPerStep
    ) {
      const s = (r0 * 1) / 100;
      if (s === 0) continue;
      const rescaled = ImageUtils.resizeUtilH(cv, this.marker, Math.round(this.marker.rows * s));
      const res = new cv.Mat();
      cv.matchTemplate(imageErodedSub, rescaled, res, cv.TM_CCOEFF_NORMED);
      rescaled.delete();
      const maxT = cv.minMaxLoc(res).maxVal as number;
      res.delete();
      if (allMaxT < maxT) {
        bestScale = s;
        allMaxT = maxT;
      }
    }

    return { bestScale, allMaxT };
  }

  applyFilter(image: Mat, _filePath: string): Mat | null {
    const cv = this.cv;
    const { QUADRANT_DIVISION } = IMAGE_PROCESSING;

    let imageErodedSub: Mat;
    if (this.applyErodeSubtract) {
      imageErodedSub = ImageUtils.normalizeUtil(cv, image);
    } else {
      const kernel = cv.matFromArray(5, 5, cv.CV_8UC1, new Array(25).fill(1));
      const eroded = new cv.Mat();
      cv.erode(
        image,
        eroded,
        kernel,
        new cv.Point(-1, -1),
        IMAGE_PROCESSING.EROSION_PARAMS.iterations,
      );
      const diff = new cv.Mat();
      cv.subtract(image, eroded, diff);
      imageErodedSub = ImageUtils.normalizeUtil(cv, diff);
      diff.delete();
      eroded.delete();
      kernel.delete();
    }

    const h1 = imageErodedSub.rows;
    const w1 = imageErodedSub.cols;
    const midh = Math.floor(h1 / QUADRANT_DIVISION.height_factor);
    const midw = Math.floor(w1 / QUADRANT_DIVISION.width_factor);
    const origins: [number, number][] = [
      [0, 0],
      [midw, 0],
      [0, midh],
      [midw, midh],
    ];

    // Draw quadrant separators (shared-memory views see this, as in numpy).
    ImageUtils.rect(cv, imageErodedSub, midw, 0, midw + 2, h1, 255, -1);
    ImageUtils.rect(cv, imageErodedSub, 0, midh, w1, midh + 2, 255, -1);

    const quads: Mat[] = [
      imageErodedSub.roi(new cv.Rect(0, 0, midw, midh)),
      imageErodedSub.roi(new cv.Rect(midw, 0, w1 - midw, midh)),
      imageErodedSub.roi(new cv.Rect(0, midh, midw, h1 - midh)),
      imageErodedSub.roi(new cv.Rect(midw, midh, w1 - midw, h1 - midh)),
    ];

    const { bestScale, allMaxT } = this.getBestMatch(imageErodedSub);
    if (bestScale === null) {
      quads.forEach((q) => q.delete());
      imageErodedSub.delete();
      return null;
    }

    const optimalMarker = ImageUtils.resizeUtilH(
      cv,
      this.marker,
      Math.round(this.marker.rows * bestScale),
    );
    const markerH = optimalMarker.rows;
    const markerW = optimalMarker.cols;

    const centres: number[][] = [];
    let sumT = 0;

    for (let k = 0; k < 4; k++) {
      const res = new cv.Mat();
      cv.matchTemplate(quads[k], optimalMarker, res, cv.TM_CCOEFF_NORMED);
      const maxT = cv.minMaxLoc(res).maxVal as number;
      if (
        maxT < this.minMatchingThreshold ||
        Math.abs(allMaxT - maxT) >= this.maxMatchingVariation
      ) {
        res.delete();
        optimalMarker.delete();
        quads.forEach((q) => q.delete());
        imageErodedSub.delete();
        return null;
      }

      const [row, col] = argMaxFirst(res);
      res.delete();
      const pt: [number, number] = [col + origins[k][0], row + origins[k][1]];

      ImageUtils.rect(
        cv,
        image,
        pt[0],
        pt[1],
        pt[0] + markerW,
        pt[1] + markerH,
        IMAGE_PROCESSING.MARKER_RECTANGLE_COLOR,
        IMAGE_PROCESSING.DEFAULT_LINE_WIDTH,
      );
      ImageUtils.rect(
        cv,
        imageErodedSub,
        pt[0],
        pt[1],
        pt[0] + markerW,
        pt[1] + markerH,
        this.applyErodeSubtract
          ? IMAGE_PROCESSING.ERODE_RECT_COLOR
          : IMAGE_PROCESSING.NORMAL_RECT_COLOR,
        4,
      );

      centres.push([pt[0] + markerW / 2, pt[1] + markerH / 2]);
      sumT += maxT;
    }

    this.thresholdCircles.push(sumT / 4);
    optimalMarker.delete();
    quads.forEach((q) => q.delete());
    imageErodedSub.delete();

    return ImageUtils.fourPointTransform(cv, image, centres);
  }
}
