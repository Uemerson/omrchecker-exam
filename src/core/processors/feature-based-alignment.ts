/**
 * Ported from src/processors/FeatureBasedAlignment.py.
 * Needs ORB + BFMatcher from OpenCV.js (features2d); throws a clear error when
 * the loaded build does not expose them.
 */
import type { Mat } from "../../types";
import { IMAGE_PROCESSING } from "../../config/defaults";
import { ImageUtils } from "../../utils/image-utils";
import { ImagePreprocessor, ProcessorContext } from "./base";

export class FeatureBasedAlignment extends ImagePreprocessor {
  private refPath: string;
  private refImg: Mat;
  private maxFeatures: number;
  private goodMatchPercent: number;
  private transform2d: boolean;
  private orb: any;

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    super(options, ctx);
    const cv = this.cv;
    this.refPath = this.options.reference as string;
    const ref = ctx.assets?.get(this.refPath);
    if (!ref) {
      throw new Error(`Reference image not found: '${this.refPath}'`);
    }
    this.refImg = ImageUtils.resizeUtil(
      cv,
      ref,
      this.tuningConfig.dimensions.processing_width,
      this.tuningConfig.dimensions.processing_height,
    );
    this.maxFeatures = parseInt(this.options.maxFeatures ?? IMAGE_PROCESSING.DEFAULT_MAX_FEATURES, 10);
    this.goodMatchPercent = this.options.goodMatchPercent ?? IMAGE_PROCESSING.DEFAULT_GOOD_MATCH_PERCENT;
    this.transform2d = this.options["2d"] ?? false;

    if (typeof cv.ORB === "function") {
      this.orb = new cv.ORB(this.maxFeatures);
    } else if (typeof cv.ORB_create === "function") {
      this.orb = cv.ORB_create(this.maxFeatures);
    } else {
      throw new Error("OpenCV.js build has no ORB (features2d). FeatureBasedAlignment is unavailable.");
    }
  }

  excludeFiles(): string[] {
    return [this.refPath];
  }

  applyFilter(image: Mat, _filePath: string): Mat {
    const cv = this.cv;
    const normalized = new cv.Mat();
    cv.normalize(image, normalized, 0, 255, cv.NORM_MINMAX);

    const kp1 = new cv.KeyPointVector();
    const desc1 = new cv.Mat();
    this.orb.detectAndCompute(normalized, new cv.Mat(), kp1, desc1);
    normalized.delete();

    const kp2 = new cv.KeyPointVector();
    const desc2 = new cv.Mat();
    this.orb.detectAndCompute(this.refImg, new cv.Mat(), kp2, desc2);

    const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
    const matches = new cv.DMatchVector();
    matcher.match(desc1, desc2, matches);

    const sorted: { queryIdx: number; trainIdx: number; distance: number }[] = [];
    for (let i = 0; i < matches.size(); i++) {
      const m = matches.get(i);
      sorted.push({ queryIdx: m.queryIdx, trainIdx: m.trainIdx, distance: m.distance });
    }
    sorted.sort((a, b) => a.distance - b.distance);
    const good = sorted.slice(0, Math.floor(sorted.length * this.goodMatchPercent));

    const points1 = new Float32Array(good.length * 2);
    const points2 = new Float32Array(good.length * 2);
    good.forEach((m, i) => {
      const p1 = kp1.get(m.queryIdx).pt;
      const p2 = kp2.get(m.trainIdx).pt;
      points1[i * 2] = p1.x;
      points1[i * 2 + 1] = p1.y;
      points2[i * 2] = p2.x;
      points2[i * 2 + 1] = p2.y;
    });

    const srcMat = cv.matFromArray(good.length, 1, cv.CV_32FC2, Array.from(points1));
    const dstMat = cv.matFromArray(good.length, 1, cv.CV_32FC2, Array.from(points2));
    const height = this.refImg.rows;
    const width = this.refImg.cols;
    const out = new cv.Mat();

    if (this.transform2d) {
      const m = cv.estimateAffine2D(srcMat, dstMat);
      cv.warpAffine(image, out, m, new cv.Size(width, height));
      m.delete();
    } else {
      const h = cv.findHomography(srcMat, dstMat, cv.RANSAC, 3);
      cv.warpPerspective(image, out, h, new cv.Size(width, height));
      h.delete();
    }

    srcMat.delete();
    dstMat.delete();
    desc1.delete();
    desc2.delete();
    kp1.delete();
    kp2.delete();
    matches.delete();
    matcher.delete();
    return out;
  }
}
