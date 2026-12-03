/**
 * Ported from src/processors/CropPage.py.
 */
import type { Mat } from "../../types";
import { IMAGE_PROCESSING } from "../../config/defaults";
import { ImageUtils } from "../../utils/image-utils";
import { ImagePreprocessor, ProcessorContext } from "./base";

function normalize(cv: any, image: Mat): Mat {
  const dst = new cv.Mat();
  cv.normalize(image, dst, 0, 255, cv.NORM_MINMAX);
  return dst;
}

function angle(p1: number[], p2: number[], p0: number[]): number {
  const dx1 = p1[0] - p0[0];
  const dy1 = p1[1] - p0[1];
  const dx2 = p2[0] - p0[0];
  const dy2 = p2[1] - p0[1];
  return (
    (dx1 * dx2 + dy1 * dy2) /
    Math.sqrt((dx1 * dx1 + dy1 * dy1) * (dx2 * dx2 + dy2 * dy2) + 1e-10)
  );
}

function checkMaxCosine(approx: number[][]): boolean {
  let maxCosine = 0;
  for (let i = 2; i < 5; i++) {
    const cosine = Math.abs(angle(approx[i % 4], approx[i - 2], approx[i - 1]));
    maxCosine = Math.max(cosine, maxCosine);
  }
  if (maxCosine >= IMAGE_PROCESSING.MAX_COSINE_THRESHOLD) return false;
  return true;
}

function validateRect(approx: number[][]): boolean {
  return approx.length === 4 && checkMaxCosine(approx);
}

export class CropPage extends ImagePreprocessor {
  private morphKernel: [number, number];

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    const k = this.options.morphKernel ?? [10, 10];
    this.morphKernel = [parseInt(k[0], 10), parseInt(k[1], 10)];
  }

  applyFilter(image: Mat, _filePath: string): Mat | null {
    const cv = this.cv;
    const blurred = new cv.Mat();
    cv.GaussianBlur(
      image,
      blurred,
      new cv.Size(IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_KERNEL[0], IMAGE_PROCESSING.DEFAULT_GAUSSIAN_BLUR_KERNEL[1]),
      0,
    );
    const normalized = normalize(cv, blurred);
    blurred.delete();

    const sheet = this.findPage(normalized);
    if (sheet.length === 0) {
      normalized.delete();
      return null;
    }
    const out = ImageUtils.fourPointTransform(cv, normalized, sheet);
    normalized.delete();
    return out;
  }

  private findPage(image: Mat): number[][] {
    const cv = this.cv;
    const normalized = normalize(cv, image);

    const truncated = new cv.Mat();
    cv.threshold(
      normalized,
      truncated,
      IMAGE_PROCESSING.PAGE_THRESHOLD_PARAMS.threshold_value,
      IMAGE_PROCESSING.PAGE_THRESHOLD_PARAMS.max_pixel_value,
      cv.THRESH_TRUNC,
    );
    normalized.delete();

    const normalized2 = normalize(cv, truncated);
    truncated.delete();

    const kernel = cv.getStructuringElement(
      cv.MORPH_RECT,
      new cv.Size(this.morphKernel[0], this.morphKernel[1]),
    );
    const closed = new cv.Mat();
    cv.morphologyEx(normalized2, closed, cv.MORPH_CLOSE, kernel);
    normalized2.delete();
    kernel.delete();

    const edge = new cv.Mat();
    cv.Canny(
      closed,
      edge,
      IMAGE_PROCESSING.CANNY_PARAMS.lower_threshold,
      IMAGE_PROCESSING.CANNY_PARAMS.upper_threshold,
    );
    closed.delete();

    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    cv.findContours(edge, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    interface Candidate {
      hull: Mat;
      area: number;
      deleted?: boolean;
    }
    const candidates: Candidate[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const hull = new cv.Mat();
      cv.convexHull(c, hull);
      candidates.push({ hull, area: cv.contourArea(hull) });
      c.delete();
    }
    candidates.sort((a, b) => b.area - a.area);
    const top = candidates.slice(0, 5);

    let sheet: number[][] = [];
    for (const candidate of top) {
      const { hull, area } = candidate;
      if (area < IMAGE_PROCESSING.MIN_PAGE_AREA_THRESHOLD) {
        continue;
      }
      const peri = cv.arcLength(hull, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(hull, approx, IMAGE_PROCESSING.APPROX_POLY_EPSILON_FACTOR * peri, true);
      if (approx.rows === 4 && approx.data32S && approx.data32S.length >= 8) {
        const pts: number[][] = [];
        const data = approx.data32S;
        for (let k = 0; k < 4; k++) pts.push([data[k * 2], data[k * 2 + 1]]);
        if (validateRect(pts)) {
          sheet = pts;
          approx.delete();
          break;
        }
      }
      approx.delete();
    }

    // Free every convex hull once.
    for (const candidate of candidates) {
      try {
        candidate.hull.delete();
      } catch {
        /* already freed by opencv.js */
      }
    }

    contours.delete();
    hierarchy.delete();
    edge.delete();
    return sheet;
  }
}
