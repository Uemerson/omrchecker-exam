/**
 * Each answer sheet carries a small QR that identifies it deterministically:
 *   { v: 1, s: <sheet>, p: <total sheets>, e: <exam fingerprint> }
 *
 * No guessing: if the QR is missing or belongs to another exam, the sheet is
 * rejected instead of being scored against the wrong key slice.
 */
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import type { Cv, Mat } from "../types";

export interface SheetMeta {
  v: 1;
  /** 1-based sheet number */
  s: number;
  /** total sheets of the exam */
  p: number;
  /** short fingerprint of the answer key */
  e: string;
}

export const QR_SIZE = 46; // points on the page (≈1.6 cm)

export function fingerprintKey(tokens: string[]): string {
  let hash = 0x811c9dc5;
  const text = tokens.join(",");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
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
      !Number.isInteger(parsed.s) ||
      parsed.s < 1 ||
      !Number.isInteger(parsed.p) ||
      parsed.p < 1 ||
      parsed.s > parsed.p ||
      typeof parsed.e !== "string" ||
      parsed.e.length < 4
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Draws the QR matrix with jsPDF (vector), in points. */
export function drawQr(doc: any, text: string, x: number, y: number, size: number): void {
  const qr = (qrcode as any)(0, "L");
  qr.addData(text);
  qr.make();

  const margin = 2; // quiet zone, in modules
  const count = qr.getModuleCount();
  const total = count + margin * 2;
  const cell = size / total;

  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, size, size, "F");
  doc.setFillColor(0, 0, 0);
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (!qr.isDark(row, col)) continue;
      doc.rect(x + (col + margin) * cell, y + (row + margin) * cell, cell, cell, "F");
    }
  }
}

/** Decodes the sheet QR from a grayscale Mat, trying full resolution first. */
export function decodeSheetMeta(cv: Cv, mat: Mat): SheetMeta | null {
  const base = Math.max(mat.cols, mat.rows);
  const attempts = [1, 0.75].map((factor) => Math.min(2600, Math.round(base * factor)));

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
    const code = jsQR(imageData.data, width, height, { inversionAttempts: "attemptBoth" });
    if (code) {
      const meta = parseSheetMeta(code.data);
      if (meta) return meta;
    }
  }
  return null;
}
