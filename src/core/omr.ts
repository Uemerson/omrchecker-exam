/**
 * Ported from src/core.py (ImageInstanceOps).
 * This is the OMR engine itself: bubble intensity sampling, global/local
 * thresholding, template alignment and response assembly.
 */
import type { Cv, Mat, OmrReadResult, OmrResponse, TuningConfig } from "../types";
import {
  CLR_BLACK,
  CLR_DARK_GRAY,
  CLR_GRAY,
  GLOBAL_PAGE_THRESHOLD_BLACK,
  GLOBAL_PAGE_THRESHOLD_WHITE,
  TEXT_SIZE,
} from "../constants";
import { ImageUtils } from "../utils/image-utils";
import type { Bubble, FieldBlock, Template } from "./template";

const round2 = (v: number): number => Math.round(v * 100) / 100;

export class ImageInstanceOps {
  readonly cv: Cv;
  readonly tuningConfig: TuningConfig;
  readonly saveImageLevel: number;
  saveImgList: Record<number, Mat[]> = {};
  /** Populated by readOmrResponse(); useful for debugging accuracy. */
  lastDebug: any = null;

  constructor(cv: Cv, tuningConfig: TuningConfig, imageInstanceOps?: ImageInstanceOps) {
    this.cv = cv;
    this.tuningConfig = tuningConfig;
    this.saveImageLevel = tuningConfig.outputs.save_image_level;
    if (imageInstanceOps) {
      this.saveImgList = imageInstanceOps.saveImgList;
    }
  }

  /** Resize to the configured processing size, then run every pre-processor. */
  applyPreprocessors(filePath: string, inOmr: Mat, template: Template): Mat | null {
    const { processing_width, processing_height } = this.tuningConfig.dimensions;
    let img = ImageUtils.resizeUtil(this.cv, inOmr, processing_width, processing_height);

    for (const preProcessor of template.pre_processors) {
      let next: Mat | null;
      try {
        next = preProcessor.applyFilter(img, filePath);
      } catch (error) {
        console.error(`[omr] preProcessor '${preProcessor.constructor.name}' failed`, error);
        if (img !== inOmr) img.delete();
        throw error;
      }
      // Never delete the caller's Mat; only intermediate results.
      if (img !== inOmr) img.delete();
      if (next === null) {
        console.warn(`[omr] preProcessor '${preProcessor.constructor.name}' returned null`);
        return null;
      }
      img = next;
    }
    return img;
  }

  readOmrResponse(template: Template, image: Mat, _name: string): OmrReadResult {
    const cv = this.cv;
    const config = this.tuningConfig;
    const autoAlign = config.alignment_params.auto_align;

    let img = ImageUtils.resizeUtil(
      cv,
      image,
      template.page_dimensions[0],
      template.page_dimensions[1],
    );
    const { min, max } = ImageUtils.minMax(cv, img);
    if (max > min) {
      const normalized = ImageUtils.normalizeUtil(cv, img);
      img.delete();
      img = normalized;
    }

    const transpLayer = img.clone();
    const finalMarked = img.clone();
    let morph = img.clone();
    this.appendSaveImg(3, morph);

    if (autoAlign) {
      // CLAHE is good for morphology, bad for thresholding.
      const clahe = cv.createCLAHE(5.0, new cv.Size(8, 8));
      const equalized = new cv.Mat();
      clahe.apply(morph, equalized);
      clahe.delete();
      morph.delete();
      morph = equalized;
      this.appendSaveImg(3, morph);

      const gamma = ImageUtils.adjustGamma(cv, morph, config.threshold_params.GAMMA_LOW);
      morph.delete();
      morph = gamma;

      cv.threshold(morph, morph, 220, 220, cv.THRESH_TRUNC);
      const normalizedMorph = ImageUtils.normalizeUtil(cv, morph);
      morph.delete();
      morph = normalizedMorph;
      this.appendSaveImg(3, morph);
    }

    if (autoAlign) {
      this.alignFieldBlocks(template, morph);
    }

    // --- Bubble mean intensities -----------------------------------------
    const allQVals: number[] = [];
    const allQStripArrs: number[][] = [];
    const allQStdVals: number[] = [];

    for (const fieldBlock of template.field_blocks) {
      const [boxW, boxH] = fieldBlock.bubble_dimensions;
      for (const fieldBlockBubbles of fieldBlock.traverse_bubbles) {
        const qStripVals: number[] = [];
        for (const pt of fieldBlockBubbles) {
          const x = pt.x + fieldBlock.shift;
          const y = pt.y;
          qStripVals.push(ImageUtils.roiMean(cv, img, x, y, boxW, boxH));
        }
        allQStdVals.push(round2(ImageUtils.std(qStripVals)));
        allQStripArrs.push(qStripVals);
        allQVals.push(...qStripVals);
      }
    }

    const [globalStdThresh] = this.getGlobalThreshold(allQStdVals);
    const [globalThr] = this.getGlobalThreshold(allQVals, 4);
    const debug: any = {
      globalThr,
      globalStdThresh,
      stds: allQStdVals,
      strips: allQStripArrs,
      values: allQVals,
      stripThresholds: [] as number[],
      shifts: template.field_blocks.map((fb: any) => [fb.name, fb.shift]),
    };
    this.lastDebug = debug;

    // --- Thresholding and response assembly ------------------------------
    const omrResponse: OmrResponse = {};
    let multiMarked = false;
    const multiRoll = false;
    let totalQStripNo = 0;
    let totalQBoxNo = 0;

    for (const fieldBlock of template.field_blocks) {
      const [boxW, boxH] = fieldBlock.bubble_dimensions;
      for (const fieldBlockBubbles of fieldBlock.traverse_bubbles) {
        const noOutliers = allQStdVals[totalQStripNo] < globalStdThresh;
        const perQStripThreshold = this.getLocalThreshold(
          allQStripArrs[totalQStripNo],
          globalThr,
          noOutliers,
        );
        debug.stripThresholds.push(perQStripThreshold);

        const detectedBubbles: Bubble[] = [];
        for (const bubble of fieldBlockBubbles) {
          const bubbleIsMarked = perQStripThreshold > allQVals[totalQBoxNo];
          totalQBoxNo += 1;

          const x = bubble.x + fieldBlock.shift;
          const y = bubble.y;

          if (bubbleIsMarked) {
            detectedBubbles.push(bubble);
            ImageUtils.rect(
              cv,
              finalMarked,
              x + boxW / 12,
              y + boxH / 12,
              x + boxW - boxW / 12,
              y + boxH - boxH / 12,
              CLR_DARK_GRAY,
              3,
            );
            ImageUtils.text(
              cv,
              finalMarked,
              String(bubble.field_value),
              x,
              y,
              TEXT_SIZE,
              20,
              Math.trunc(1 + 3.5 * TEXT_SIZE),
            );
          } else {
            ImageUtils.rect(
              cv,
              finalMarked,
              x + boxW / 10,
              y + boxH / 10,
              x + boxW - boxW / 10,
              y + boxH - boxH / 10,
              CLR_GRAY,
              -1,
            );
          }
        }

        for (const bubble of detectedBubbles) {
          const label = bubble.field_label;
          const value = bubble.field_value;
          const multiMarkedLocal = label in omrResponse;
          omrResponse[label] = multiMarkedLocal
            ? `${omrResponse[label]}${value}`
            : value;
          multiMarked = multiMarked || multiMarkedLocal;
        }

        if (detectedBubbles.length === 0) {
          omrResponse[fieldBlockBubbles[0].field_label] = fieldBlock.empty_val;
        }

        totalQStripNo += 1;
      }
    }

    cv.addWeighted(finalMarked, 0.65, transpLayer, 0.35, 0, finalMarked);
    this.appendSaveImg(2, finalMarked);

    img.delete();
    transpLayer.delete();
    morph.delete();

    return { response: omrResponse, finalMarked, multiMarked, multiRoll };
  }

  private alignFieldBlocks(template: Template, morph: Mat): void {
    const cv = this.cv;
    const config = this.tuningConfig;

    const vKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(2, 10));
    let morphV = new cv.Mat();
    cv.morphologyEx(morph, morphV, cv.MORPH_OPEN, vKernel, new cv.Point(-1, -1), 3);
    vKernel.delete();

    cv.threshold(morphV, morphV, 200, 200, cv.THRESH_TRUNC);
    const normalized = ImageUtils.normalizeUtil(cv, morphV);
    morphV.delete();
    morphV = normalized;
    cv.bitwise_not(morphV, morphV);
    this.appendSaveImg(3, morphV);

    cv.threshold(morphV, morphV, 60, 255, cv.THRESH_BINARY);
    const kernel5 = cv.matFromArray(5, 5, cv.CV_8UC1, new Array(25).fill(1));
    cv.erode(morphV, morphV, kernel5, new cv.Point(-1, -1), 2);
    kernel5.delete();
    this.appendSaveImg(6, morphV);

    const { match_col, max_steps, stride, thickness } = config.alignment_params;

    for (const fieldBlock of template.field_blocks) {
      const s = fieldBlock.origin;
      const d = fieldBlock.dimensions;
      let shift = 0;
      let steps = 0;
      while (steps < max_steps) {
        const leftMean = ImageUtils.roiMean(
          cv,
          morphV,
          s[0] + shift - thickness,
          s[1],
          match_col,
          d[1],
        );
        const rightMean = ImageUtils.roiMean(
          cv,
          morphV,
          s[0] + shift - match_col + d[0] + thickness,
          s[1],
          match_col,
          d[1],
        );
        const leftShift = leftMean > 100;
        const rightShift = rightMean > 100;
        if (leftShift) {
          if (rightShift) break;
          shift -= stride;
        } else {
          if (rightShift) shift += stride;
          else break;
        }
        steps += 1;
      }
      fieldBlock.shift = shift;
    }

    morphV.delete();
  }

  drawTemplateLayout(
    img: Mat,
    template: Template,
    shifted = true,
    drawQvals = false,
    border = -1,
  ): Mat {
    const cv = this.cv;
    const finalAlign = img.clone();
    for (const fieldBlock of template.field_blocks) {
      const s = fieldBlock.origin;
      const d = fieldBlock.dimensions;
      const [boxW, boxH] = fieldBlock.bubble_dimensions;
      const shift = fieldBlock.shift;

      const x1 = shifted ? s[0] + shift : s[0];
      ImageUtils.rect(cv, finalAlign, x1, s[1], x1 + d[0], s[1] + d[1], CLR_BLACK, 3);

      for (const fieldBlockBubbles of fieldBlock.traverse_bubbles) {
        for (const pt of fieldBlockBubbles) {
          const x = shifted ? pt.x + fieldBlock.shift : pt.x;
          const y = pt.y;
          ImageUtils.rect(
            cv,
            finalAlign,
            x + boxW / 10,
            y + boxH / 10,
            x + boxW - boxW / 10,
            y + boxH - boxH / 10,
            CLR_GRAY,
            border,
          );
          if (drawQvals) {
            const value = Math.trunc(ImageUtils.roiMean(cv, img, x, y, boxW, boxH));
            ImageUtils.text(cv, finalAlign, `${value}`, x + 2, y + (boxH * 2) / 3, 0.6, CLR_BLACK, 2);
          }
        }
      }

      if (shifted) {
        const size = cv.getTextSize(fieldBlock.name, cv.FONT_HERSHEY_SIMPLEX, TEXT_SIZE, 4);
        ImageUtils.text(
          cv,
          finalAlign,
          fieldBlock.name,
          s[0] + d[0] - size.width,
          s[1] - size.height,
          TEXT_SIZE,
          CLR_BLACK,
          4,
        );
      }
    }
    return finalAlign;
  }

  getGlobalThreshold(valsOrig: number[], looseness = 1): [number, number, number] {
    const config = this.tuningConfig;
    const { MIN_JUMP, JUMP_DELTA, PAGE_TYPE_FOR_THRESHOLD } = config.threshold_params;
    const globalDefaultThreshold =
      PAGE_TYPE_FOR_THRESHOLD === "white"
        ? GLOBAL_PAGE_THRESHOLD_WHITE
        : GLOBAL_PAGE_THRESHOLD_BLACK;

    const qVals = [...valsOrig].sort((a, b) => a - b);
    const ls = Math.floor((looseness + 1) / 2);
    const l = qVals.length - ls;
    let max1 = MIN_JUMP;
    let thr1 = globalDefaultThreshold;
    for (let i = ls; i < l; i++) {
      const jump = qVals[i + ls] - qVals[i - ls];
      if (jump > max1) {
        max1 = jump;
        thr1 = qVals[i - ls] + jump / 2;
      }
    }

    const globalThr = thr1;
    const jLow = thr1 - Math.floor(max1 / 2);
    const jHigh = thr1 + Math.floor(max1 / 2);
    // thr2/JUMP_DELTA are deprecated upstream; kept for API parity.
    void JUMP_DELTA;
    return [globalThr, jLow, jHigh];
  }

  getLocalThreshold(qVals: number[], globalThr: number, noOutliers: boolean): number {
    const config = this.tuningConfig;
    const sorted = [...qVals].sort((a, b) => a - b);
    let thr1: number;

    if (sorted.length < 3) {
      const range = Math.max(...sorted) - Math.min(...sorted);
      thr1 = range < config.threshold_params.MIN_GAP ? globalThr : mean(sorted);
    } else {
      const l = sorted.length - 1;
      let max1 = config.threshold_params.MIN_JUMP;
      thr1 = 255;
      for (let i = 1; i < l; i++) {
        const jump = sorted[i + 1] - sorted[i - 1];
        if (jump > max1) {
          max1 = jump;
          thr1 = sorted[i - 1] + jump / 2;
        }
      }

      const confidentJump =
        config.threshold_params.MIN_JUMP + config.threshold_params.CONFIDENT_SURPLUS;
      if (max1 < confidentJump && noOutliers) {
        thr1 = globalThr;
      }
    }
    return thr1;
  }

  appendSaveImg(key: number, img: Mat): void {
    if (this.saveImageLevel >= key) {
      if (!this.saveImgList[key]) this.saveImgList[key] = [];
      this.saveImgList[key].push(img.clone());
    }
  }

  getSaveImg(key: number): Mat[] {
    return this.saveImgList[key] ?? [];
  }

  resetAllSaveImg(): void {
    for (const key of Object.keys(this.saveImgList)) {
      for (const mat of this.saveImgList[Number(key)]) mat.delete();
    }
    this.saveImgList = {};
  }
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}
