/**
 * The answer sheet carries a QR describing its own geometry:
 *   { v: 1, n: <questions>, o: [alternatives per question] }
 *
 * That makes the reader independent from the generator: any sheet printed by
 * the app can be read later, in another browser, without loading files.
 */
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import type { Cv, Mat } from "../types";

export interface SheetMeta {
  v: 1;
  n: number;
  o: number[];
}

export function encodeSheetMeta(meta: SheetMeta): string {
  return JSON.stringify(meta);
}

export function parseSheetMeta(text: string | null | undefined): SheetMeta | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as SheetMeta;
    if (
      parsed?.v !== 1 ||
      !Number.isInteger(parsed.n) ||
      parsed.n < 1 ||
      !Array.isArray(parsed.o) ||
      parsed.o.length !== parsed.n ||
      !parsed.o.every((value) => Number.isInteger(value) && value >= 2 && value <= 8)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Draws the QR matrix with jsPDF, in points. Returns the occupied size. */
export function drawQr(
  doc: any,
  text: string,
  x: number,
  y: number,
  size: number,
): void {
  const qr = (qrcode as any)(0, "M");
  qr.addData(text);
  qr.make();

  const margin = 2; // modules of quiet zone
  const count = qr.getModuleCount();
  const total = count + margin * 2;
  const cell = size / total;

  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, size, size, "F");
  doc.setFillColor(0, 0, 0);
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (!qr.isDark(row, col)) continue;
      doc.rect(x + (col + margin) * cell, y + (row + margin) * cell, cell, cell, "F");
    }
  }
}

/** Decodes the sheet QR from a grayscale Mat, trying full resolution first. */
export function decodeSheetMeta(cv: Cv, mat: Mat): SheetMeta | null {
  const base = Math.max(mat.cols, mat.rows);
  // jsQR needs ~3px per module; downscaling a printed sheet too much breaks it.
  const attempts = [1, 0.7, 0.5].map((factor) =>
    Math.min(2600, Math.round(base * factor)),
  );

  for (const target of attempts) {
    const scale = Math.min(1, target / base);
    const width = Math.max(1, Math.round(mat.cols * scale));
    const height = Math.max(1, Math.round(mat.rows * scale));

    const resized = new cv.Mat();
    cv.resize(mat, resized, new cv.Size(width, height), 0, 0, cv.INTER_AREA);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    cv.imshow(canvas, resized);
    resized.delete();

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const imageData = ctx.getImageData(0, 0, width, height);
    const code = jsQR(imageData.data, width, height, { attempts: undefined, inversionAttempts: "attemptBoth" } as any);
    if (code) {
      const meta = parseSheetMeta(code.data);
      if (meta) return meta;
    }
  }
  return null;
}
