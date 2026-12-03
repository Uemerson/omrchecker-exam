/**
 * Ported from src/utils/parsing.py.
 */
import type { AnswerItem, OmrResponse } from "../types";
import { FIELD_LABEL_NUMBER_REGEX, FIELD_STRING_REGEX_GROUPS } from "../constants";

export function parseFieldString(fieldString: string): string[] {
  if (fieldString.includes(".")) {
    const match = FIELD_STRING_REGEX_GROUPS.exec(fieldString);
    if (!match) {
      throw new Error(`Invalid field string: '${fieldString}'`);
    }
    const [, prefix, startStr, endStr] = match;
    const start = parseInt(startStr, 10);
    const end = parseInt(endStr, 10);
    if (start >= end) {
      throw new Error(
        `Invalid range in fields string: '${fieldString}', start: ${start} is not less than end: ${end}`,
      );
    }
    const out: string[] = [];
    for (let n = start; n <= end; n++) out.push(`${prefix}${n}`);
    return out;
  }
  return [fieldString];
}

export function parseFields(key: string, fields: string[]): string[] {
  const parsed: string[] = [];
  const seen = new Set<string>();
  for (const fieldString of fields) {
    const current = parseFieldString(fieldString);
    for (const f of current) {
      if (seen.has(f)) {
        throw new Error(
          `Given field string '${fieldString}' has overlapping field(s) with other fields in '${key}': ${fields}`,
        );
      }
    }
    current.forEach((f) => seen.add(f));
    parsed.push(...current);
  }
  return parsed;
}

export function customSortOutputColumns(fieldLabel: string): [string, number] {
  const match = FIELD_LABEL_NUMBER_REGEX.exec(fieldLabel);
  const prefix = match?.[1] ?? fieldLabel;
  const suffix = match?.[2] ?? "";
  return [prefix, suffix.length > 0 ? parseInt(suffix, 10) : 0];
}

export function compareOutputColumns(a: string, b: string): number {
  const [pa, na] = customSortOutputColumns(a);
  const [pb, nb] = customSortOutputColumns(b);
  if (pa < pb) return -1;
  if (pa > pb) return 1;
  return na - nb;
}

/** Python's Fraction("1/2") / float("0.5") equivalent. */
export function parseFloatOrFraction(value: number | string): number {
  if (typeof value === "string" && value.includes("/")) {
    const [num, den] = value.split("/");
    const numerator = parseFloat(num);
    const denominator = parseFloat(den);
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
      throw new Error(`Invalid fraction: '${value}'`);
    }
    return numerator / denominator;
  }
  const n = Number(value);
  if (Number.isNaN(n)) throw new Error(`Invalid number: '${value}'`);
  return n;
}

export interface TemplateLike {
  custom_labels: Record<string, string[]>;
  non_custom_labels: Set<string> | string[];
}

export function getConcatenatedResponse(
  omrResponse: OmrResponse,
  template: TemplateLike,
): OmrResponse {
  const concatenated: OmrResponse = {};
  for (const [fieldLabel, keys] of Object.entries(template.custom_labels)) {
    concatenated[fieldLabel] = keys.map((k) => omrResponse[k] ?? "").join("");
  }
  const nonCustom = template.non_custom_labels;
  const iterable = nonCustom instanceof Set ? nonCustom : nonCustom;
  for (const fieldLabel of iterable) {
    concatenated[fieldLabel] = omrResponse[fieldLabel];
  }
  return concatenated;
}

/**
 * Python's ast.literal_eval for the small subset used by answer-key CSVs:
 * `['A', 1]`, `[['A', 1], ['B', 2]]`, `["A", "B"]`.
 */
export function parseAnswerColumn(answerColumn: string): AnswerItem {
  const trimmed = answerColumn.trim();
  if (trimmed.startsWith("[")) {
    const jsonish = trimmed.replace(/'/g, '"').replace(/,\s*]/g, "]");
    try {
      return JSON.parse(jsonish) as AnswerItem;
    } catch {
      throw new Error(`Unable to parse answer column: '${answerColumn}'`);
    }
  }
  if (trimmed.includes(",")) {
    return trimmed.split(",").map((s) => s.trim());
  }
  return answerColumn;
}

/** Minimal CSV parser for answer keys (`question,answer` per line). */
export function parseAnswerKeyCsv(csv: string): { questions: string[]; answers: AnswerItem[] } {
  const questions: string[] = [];
  const answers: AnswerItem[] = [];
  for (const rawLine of csv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const comma = line.indexOf(",");
    if (comma < 0) continue;
    const question = line.slice(0, comma).trim();
    const answer = line.slice(comma + 1).trim();
    if (!question) continue;
    questions.push(question);
    answers.push(parseAnswerColumn(answer));
  }
  return { questions, answers };
}
