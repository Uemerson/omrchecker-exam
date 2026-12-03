/**
 * Ported from src/utils/image.py.
 * All functions take the OpenCV.js namespace explicitly so the core stays testable.
 */
import type { Cv, Mat } from "../types";

export type PointTuple = [number, number];

export class ImageUtils {
  static clone(_cv: Cv, img: Mat): Mat {
    return img.clone();
  }

  /** cv2.resize with an explicit width, height derived from the aspect ratio. */
  static resizeUtil(cv: Cv, img: Mat, uWidth: number, uHeight?: number): Mat {
    let height = uHeight;
    if (height === undefined || height === null) {
      height = Math.round((img.rows * uWidth) / img.cols);
    }
    const dst = new cv.Mat();
    cv.resize(
      img,
      dst,
      new cv.Size(Math.round(uWidth), Math.round(height)),
      0,
      0,
      cv.INTER_LINEAR,
    );
    return dst;
  }

  /** cv2.resize with an explicit height, width derived from the aspect ratio. */
  static resizeUtilH(cv: Cv, img: Mat, uHeight: number, uWidth?: number): Mat {
    let width = uWidth;
    if (width === undefined || width === null) {
      width = Math.round((img.cols * uHeight) / img.rows);
    }
    return ImageUtils.resizeUtil(cv, img, width, uHeight);
  }

  /** cv2.normalize(img, None, alpha=0, beta=255, NORM_MINMAX). */
  static normalizeUtil(cv: Cv, img: Mat, alpha = 0, beta = 255): Mat {
    const dst = new cv.Mat();
    cv.normalize(img, dst, alpha, beta, cv.NORM_MINMAX);
    return dst;
  }

  /** cv2.LUT with a gamma table. */
  static adjustGamma(cv: Cv, image: Mat, gamma = 1.0): Mat {
    const invGamma = 1.0 / gamma;
    const table = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      table[i] = Math.round(Math.pow(i / 255.0, invGamma) * 255);
    }
    const lut = cv.matFromArray(1, 256, cv.CV_8UC1, Array.from(table));
    const dst = new cv.Mat();
    cv.LUT(image, lut, dst);
    lut.delete();
    return dst;
  }

  static orderPoints(pts: number[][]): PointTuple[] {
    const rect: PointTuple[] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    const sums = pts.map((p) => p[0] + p[1]);
    // np.diff([x, y]) === y - x
    const diffs = pts.map((p) => p[1] - p[0]);
    rect[0] = pts[sums.indexOf(Math.min(...sums))] as PointTuple;
    rect[2] = pts[sums.indexOf(Math.max(...sums))] as PointTuple;
    rect[1] = pts[diffs.indexOf(Math.min(...diffs))] as PointTuple;
    rect[3] = pts[diffs.indexOf(Math.max(...diffs))] as PointTuple;
    return rect;
  }

  /** imutils-style four point perspective transform. */
  static fourPointTransform(cv: Cv, image: Mat, pts: number[][]): Mat {
    const [tl, tr, br, bl] = ImageUtils.orderPoints(pts);

    const widthA = Math.sqrt((br[0] - bl[0]) ** 2 + (br[1] - bl[1]) ** 2);
    const widthB = Math.sqrt((tr[0] - tl[0]) ** 2 + (tr[1] - tl[1]) ** 2);
    const maxWidth = Math.max(Math.round(widthA), Math.round(widthB));

    const heightA = Math.sqrt((tr[0] - br[0]) ** 2 + (tr[1] - br[1]) ** 2);
    const heightB = Math.sqrt((tl[0] - bl[0]) ** 2 + (tl[1] - bl[1]) ** 2);
    const maxHeight = Math.max(Math.round(heightA), Math.round(heightB));

    const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
      tl[0], tl[1],
      tr[0], tr[1],
      br[0], br[1],
      bl[0], bl[1],
    ]);
    const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
      0, 0,
      maxWidth - 1, 0,
      maxWidth - 1, maxHeight - 1,
      0, maxHeight - 1,
    ]);
    const transform = cv.getPerspectiveTransform(srcTri, dstTri);
    const warped = new cv.Mat();
    cv.warpPerspective(
      image,
      warped,
      transform,
      new cv.Size(maxWidth, maxHeight),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(),
    );
    srcTri.delete();
    dstTri.delete();
    transform.delete();
    return warped;
  }

  /** cv2.mean over a rectangular region, clamped to the image bounds. */
  static roiMean(
    cv: Cv,
    img: Mat,
    x: number,
    y: number,
    w: number,
    h: number,
  ): number {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(img.cols, Math.round(x + w));
    const y1 = Math.min(img.rows, Math.round(y + h));
    const rw = x1 - x0;
    const rh = y1 - y0;
    if (rw <= 0 || rh <= 0) return 0;
    const roi = img.roi(new cv.Rect(x0, y0, rw, rh));
    const mean = cv.mean(roi)[0];
    roi.delete();
    return mean;
  }

  /** Population standard deviation (numpy default ddof=0). */
  static std(values: number[]): number {
    if (values.length === 0) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance =
      values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
    return Math.sqrt(variance);
  }

  static minMax(cv: Cv, img: Mat): { min: number; max: number } {
    // cv.minMaxLoc needs a single channel mat; all inputs here are grayscale.
    const res = cv.minMaxLoc(img);
    return { min: res.minVal, max: res.maxVal };
  }

  /** Annotate helper: draw a rounded rectangle on a grayscale Mat. */
  static rect(
    cv: Cv,
    img: Mat,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number,
    thickness: number,
  ): void {
    cv.rectangle(
      img,
      new cv.Point(Math.round(x1), Math.round(y1)),
      new cv.Point(Math.round(x2), Math.round(y2)),
      new cv.Scalar(color),
      thickness,
    );
  }

  static text(
    cv: Cv,
    img: Mat,
    text: string,
    x: number,
    y: number,
    scale: number,
    color: number,
    thickness: number,
  ): void {
    cv.putText(
      img,
      text,
      new cv.Point(Math.round(x), Math.round(y)),
      cv.FONT_HERSHEY_SIMPLEX,
      scale,
      new cv.Scalar(color),
      thickness,
    );
  }
}
