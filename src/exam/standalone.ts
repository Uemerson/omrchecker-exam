/**
 * Standalone answer-sheet template.
 *
 * The sheet geometry only depends on the number of questions, so the reader can
 * rebuild it without any generated file. Every row is sampled with the maximum
 * number of alternatives: a sheet printed with fewer options simply has blank
 * paper where the extra bubbles would be, which the threshold ignores.
 */
import type { TemplateJson } from "../types";
import { buildEvaluation, buildTemplate, computeSheetLayout } from "./layout";
import { SHEET_OPTIONS } from "./types";

export function buildTemplateFromCounts(optionCounts: number[]): TemplateJson {
  const layout = computeSheetLayout(optionCounts.length);
  return buildTemplate(optionCounts, layout);
}

/** Fallback when the sheet has no readable QR: assumes a uniform option count. */
export function buildSheetTemplate(questionCount: number): TemplateJson {
  return buildTemplateFromCounts(Array.from({ length: questionCount }, () => SHEET_OPTIONS));
}


export { buildEvaluation };
