/**
 * Ported from src/evaluation.py.
 * Scoring, marking schemes and evaluation explanations.
 */
import type {
  AnswerItem,
  EvaluationJson,
  OmrResponse,
  TemplateJson,
  TuningConfig,
} from "../types";
import {
  BONUS_SECTION_PREFIX,
  DEFAULT_SECTION_KEY,
  MARKING_VERDICT_TYPES,
} from "../constants";
import { parseAnswerKeyCsv, parseFields, parseFloatOrFraction } from "../utils/parsing";

export type Verdict = (typeof MARKING_VERDICT_TYPES)[number] | `correct-${string}`;

export interface ExplanationRow {
  question: string;
  marked: string;
  answers: string;
  verdict: string;
  delta: number;
  score: number;
  section?: string;
}

function isStandardAnswer(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1;
}

function isMarkingScore(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number";
}

export class AnswerMatcher {
  sectionMarkingScheme: SectionMarkingScheme;
  answerItem: AnswerItem;
  answerType: "standard" | "multiple-correct" | "multiple-correct-weighted";
  marking!: Record<string, number>;
  emptyVal: string;

  constructor(answerItem: AnswerItem, sectionMarkingScheme: SectionMarkingScheme) {
    this.sectionMarkingScheme = sectionMarkingScheme;
    this.answerItem = answerItem;
    this.answerType = this.validateAndGetAnswerType(answerItem);
    this.emptyVal = sectionMarkingScheme.empty_val;
    this.setDefaultsFromScheme(sectionMarkingScheme);
  }

  private validateAndGetAnswerType(
    answerItem: AnswerItem,
  ): "standard" | "multiple-correct" | "multiple-correct-weighted" {
    if (isStandardAnswer(answerItem)) return "standard";

    if (Array.isArray(answerItem)) {
      const arr = answerItem as unknown[];
      if (arr.length >= 2 && arr.every(isStandardAnswer)) return "multiple-correct";
      if (
        arr.length >= 1 &&
        arr.every((item) => Array.isArray(item) && item.length === 2) &&
        arr.every(
          (item) =>
            isStandardAnswer((item as unknown[])[0]) &&
            isMarkingScore((item as unknown[])[1]),
        )
      ) {
        return "multiple-correct-weighted";
      }
    }

    throw new Error(`Unable to determine answer type for answer item: ${JSON.stringify(answerItem)}`);
  }

  private setDefaultsFromScheme(scheme: SectionMarkingScheme): void {
    this.marking = { ...scheme.marking } as Record<string, number>;
    if (this.answerType === "multiple-correct") {
      for (const allowed of this.answerItem as string[]) {
        this.marking[`correct-${allowed}`] = this.marking["correct"];
      }
    } else if (this.answerType === "multiple-correct-weighted") {
      for (const [allowed, score] of this.answerItem as [string, number | string][]) {
        this.marking[`correct-${allowed}`] = parseFloatOrFraction(score);
      }
    }
  }

  getSectionExplanation(): string {
    if (this.answerType === "multiple-correct-weighted") {
      return `Custom: ${JSON.stringify(this.marking)}`;
    }
    return this.sectionMarkingScheme.section_key;
  }

  getVerdictMarking(markedAnswer: string): [Verdict, number] {
    let verdict: string;
    if (this.answerType === "standard") {
      verdict = this.getStandardVerdict(markedAnswer);
    } else if (this.answerType === "multiple-correct") {
      verdict = this.getMultipleCorrectVerdict(markedAnswer);
    } else {
      verdict = this.getMultipleCorrectWeightedVerdict(markedAnswer);
    }
    return [verdict as Verdict, this.marking[verdict]];
  }

  private getStandardVerdict(markedAnswer: string): Verdict {
    if (markedAnswer === this.emptyVal) return "unmarked";
    return markedAnswer === this.answerItem ? "correct" : "incorrect";
  }

  private getMultipleCorrectVerdict(markedAnswer: string): Verdict {
    const allowed = this.answerItem as string[];
    if (markedAnswer === this.emptyVal) return "unmarked";
    if (allowed.includes(markedAnswer)) return `correct-${markedAnswer}` as Verdict;
    return "incorrect";
  }

  private getMultipleCorrectWeightedVerdict(markedAnswer: string): Verdict {
    const allowed = (this.answerItem as [string, number | string][]).map(([a]) => a);
    if (markedAnswer === this.emptyVal) return "unmarked";
    if (allowed.includes(markedAnswer)) return `correct-${markedAnswer}` as Verdict;
    return "incorrect";
  }

  toString(): string {
    if (typeof this.answerItem === "string") return this.answerItem;
    return JSON.stringify(this.answerItem);
  }
}

export class SectionMarkingScheme {
  section_key: string;
  empty_val: string;
  marking: Record<string, number>;
  questions: string[] | null;

  constructor(sectionKey: string, sectionScheme: any, emptyVal: string) {
    this.empty_val = emptyVal;
    this.section_key = sectionKey;
    if (sectionKey === DEFAULT_SECTION_KEY) {
      this.questions = null;
      this.marking = this.parseSchemeMarking(sectionScheme);
    } else {
      this.questions = parseFields(sectionKey, sectionScheme.questions);
      this.marking = this.parseSchemeMarking(sectionScheme.marking);
    }
  }

  private parseSchemeMarking(marking: Record<string, number | string>): Record<string, number> {
    const parsed: Record<string, number> = {};
    for (const verdictType of MARKING_VERDICT_TYPES) {
      const value = parseFloatOrFraction(marking[verdictType]);
      if (
        value > 0 &&
        verdictType === "incorrect" &&
        !this.section_key.startsWith(BONUS_SECTION_PREFIX)
      ) {
        console.warn(
          `Found positive marks(${Math.round(value * 100) / 100}) for incorrect answer in schema '${this.section_key}'. For Bonus sections, add a prefix 'BONUS_'.`,
        );
      }
      parsed[verdictType] = value;
    }
    return parsed;
  }

  toString(): string {
    return this.section_key;
  }
}

export interface EvaluationConfigInput {
  evaluation: EvaluationJson;
  questionToScheme?: Record<string, SectionMarkingScheme>;
  sectionSchemes?: Record<string, SectionMarkingScheme>;
  defaultScheme?: SectionMarkingScheme;
  hasNonDefaultSection?: boolean;
  answerKeyCsv?: string;
  templateJson?: TemplateJson;
  emptyValue?: string;
}

export class EvaluationConfig {
  should_explain_scoring: boolean;
  enable_evaluation_table_to_csv: boolean;
  exclude_files: string[] = [];
  questions_in_order: string[] = [];
  answers_in_order: AnswerItem[] = [];
  section_marking_schemes: Record<string, SectionMarkingScheme> = {};
  question_to_scheme: Record<string, SectionMarkingScheme> = {};
  default_marking_scheme!: SectionMarkingScheme;
  has_non_default_section = false;
  question_to_answer_matcher: Record<string, AnswerMatcher> = {};
  explanation_rows: ExplanationRow[] = [];

  constructor(evaluation: EvaluationJson, emptyValue: string, answerKeyCsv?: string) {
    const options = evaluation.options ?? ({} as EvaluationJson["options"]);
    this.should_explain_scoring = options.should_explain_scoring ?? false;
    this.enable_evaluation_table_to_csv = options.enable_evaluation_table_to_csv ?? false;

    let questions: string[];
    let answers: AnswerItem[];

    if (evaluation.source_type === "csv") {
      if (!answerKeyCsv) {
        throw new Error(
          "Evaluation uses source_type 'csv' but no answer key CSV was provided.",
        );
      }
      const parsed = parseAnswerKeyCsv(answerKeyCsv);
      questions = parsed.questions;
      answers = parsed.answers;
    } else {
      questions = parseFields("questions_in_order", options.questions_in_order ?? []);
      answers = (options.answers_in_order ?? []) as AnswerItem[];
    }

    this.questions_in_order = questions;
    this.answers_in_order = answers;
    this.validateQuestions(answers);

    for (const [sectionKey, sectionScheme] of Object.entries(evaluation.marking_schemes ?? {})) {
      const scheme = new SectionMarkingScheme(sectionKey, sectionScheme, emptyValue);
      if (sectionKey !== DEFAULT_SECTION_KEY) {
        this.section_marking_schemes[sectionKey] = scheme;
        for (const q of scheme.questions ?? []) this.question_to_scheme[q] = scheme;
        this.has_non_default_section = true;
      } else {
        this.default_marking_scheme = scheme;
      }
    }

    this.validateMarkingSchemes();
    this.question_to_answer_matcher = this.parseAnswersAndMapQuestions(answers);
  }

  prepareAndValidateOmrResponse(omrResponse: OmrResponse): void {
    this.explanation_rows = [];
    const omrQuestions = new Set(Object.keys(omrResponse));
    const allQuestions = new Set(this.questions_in_order);
    const missing = [...allQuestions].filter((q) => !omrQuestions.has(q)).sort();
    if (missing.length > 0) {
      throw new Error(`Some questions are missing in the OMR response: ${missing}`);
    }
  }

  matchAnswerForQuestion(
    currentScore: number,
    question: string,
    markedAnswer: string,
  ): number {
    const matcher = this.question_to_answer_matcher[question];
    const [verdict, delta] = matcher.getVerdictMarking(markedAnswer);
    this.conditionallyAddExplanation(matcher, delta, markedAnswer, verdict, question, currentScore);
    return delta;
  }

  private conditionallyAddExplanation(
    matcher: AnswerMatcher,
    delta: number,
    markedAnswer: string,
    verdict: string,
    question: string,
    currentScore: number,
  ): void {
    if (!this.should_explain_scoring) return;
    const verdictLabels: Record<string, string> = {
      correct: "Correta",
      incorrect: "Errada",
      unmarked: "Em branco",
    };
    const verdictLabel = verdict.startsWith("correct-")
      ? `Correta (${verdict.slice("correct-".length)})`
      : verdictLabels[verdict] ?? verdict;

    const row: ExplanationRow = {
      question,
      marked: markedAnswer,
      answers: matcher.toString(),
      verdict: verdictLabel,
      delta,
      score: Math.round((currentScore + delta) * 100) / 100,
    };
    if (this.has_non_default_section) row.section = matcher.getSectionExplanation();
    this.explanation_rows.push(row);
  }

  private parseAnswersAndMapQuestions(answers: AnswerItem[]): Record<string, AnswerMatcher> {
    const map: Record<string, AnswerMatcher> = {};
    this.questions_in_order.forEach((question, i) => {
      const scheme = this.getMarkingSchemeForQuestion(question);
      map[question] = new AnswerMatcher(answers[i], scheme);
    });
    return map;
  }

  private getMarkingSchemeForQuestion(question: string): SectionMarkingScheme {
    return this.question_to_scheme[question] ?? this.default_marking_scheme;
  }

  private validateQuestions(answers: AnswerItem[]): void {
    if (this.questions_in_order.length !== answers.length) {
      throw new Error(
        `Unequal lengths for questions_in_order and answers_in_order (${this.questions_in_order.length} != ${answers.length})`,
      );
    }
  }

  private validateMarkingSchemes(): void {
    let sectionQuestions = new Set<string>();
    for (const [sectionKey, scheme] of Object.entries(this.section_marking_schemes)) {
      if (sectionKey === DEFAULT_SECTION_KEY) continue;
      const current = new Set(scheme.questions ?? []);
      for (const q of current) {
        if (sectionQuestions.has(q)) {
          throw new Error(`Section '${sectionKey}' has overlapping question(s) with other sections`);
        }
      }
      sectionQuestions = new Set([...sectionQuestions, ...current]);
    }
    const all = new Set(this.questions_in_order);
    const missing = [...sectionQuestions].filter((q) => !all.has(q)).sort();
    if (missing.length > 0) {
      throw new Error(`Some questions are missing in the answer key for the given marking scheme: ${missing}`);
    }
  }
}

export function evaluateConcatenatedResponse(
  concatenatedResponse: OmrResponse,
  evaluationConfig: EvaluationConfig,
): { score: number; explanation: ExplanationRow[] } {
  evaluationConfig.prepareAndValidateOmrResponse(concatenatedResponse);
  let score = 0.0;
  for (const question of evaluationConfig.questions_in_order) {
    const marked = concatenatedResponse[question];
    score += evaluationConfig.matchAnswerForQuestion(score, question, marked);
  }
  return { score: Math.round(score * 10000) / 10000, explanation: evaluationConfig.explanation_rows };
}

export type { TuningConfig };
