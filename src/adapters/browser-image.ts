/**
 * Browser adapters: image sources -> grayscale cv.Mat, and Mat -> canvas.
 * Handles phone photo EXIF orientation (upstream Python does not need this).
 */
import type { Cv, Mat } from "../types";

export type ImageSource =
  | Blob
  | string
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageBitmap
  | OffscreenCanvas;

async function toBitmap(source: ImageSource): Promise<ImageBitmap | HTMLCanvasElement> {
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) return source;
  if (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) {
    return await createImageBitmap(source as any);
  }
  if (source instanceof HTMLCanvasElement) return source;
  if (source instanceof HTMLImageElement) return await createImageBitmap(source);

  if (typeof source === "string") {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Failed to fetch image: ${source} (${res.status})`);
    const blob = await res.blob();
    return toBitmap(blob);
  }

  if (source instanceof Blob) {
    // Faithful to cv2.imread, which ignores EXIF orientation. Pass
    // `applyExif` when you need phone photos auto-rotated.
    try {
      return await createImageBitmap(source, { imageOrientation: "none" });
    } catch {
      return await createImageBitmap(source);
    }
  }

  throw new Error("Unsupported image source");
}

/** Loads any image source as a grayscale Mat, downscaled to `maxDim`. */
export async function sourceToGrayMat(
  cv: Cv,
  source: ImageSource,
  maxDim = 2400,
): Promise<Mat> {
  const bitmap = await toBitmap(source);
  const width = (bitmap as any).width as number;
  const height = (bitmap as any).height as number;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(bitmap as any, 0, 0, canvas.width, canvas.height);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rgba = cv.matFromImageData(imageData);
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  rgba.delete();
  return gray;
}

export function matToCanvas(cv: Cv, mat: Mat, canvas: HTMLCanvasElement): void {
  canvas.width = mat.cols;
  canvas.height = mat.rows;
  cv.imshow(canvas, mat);
}

export function matToDataUrl(cv: Cv, mat: Mat): string {
  const canvas = document.createElement("canvas");
  matToCanvas(cv, mat, canvas);
  return canvas.toDataURL("image/png");
}
