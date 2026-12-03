export interface Question {
  text: string;
  options: string[];
  /** Letters of the correct alternatives (one or more). */
  correct?: string[];
}

export interface ExamSpec {
  title: string;
  instructions?: string;
  questions: Question[];
  /** Optional answer key, one letter per question (A..E). */
  answerKey?: string[];
  /** One answer sheet per student (name pre-printed). Empty = blank sheets. */
  students?: string[];
  blankSheets?: number;
  /** 2 or 3 columns on the answer sheet (auto when omitted). */
  columns?: number;
}

export interface GeneratedExam {
  pdf: Blob;
  template: unknown;
  evaluation?: unknown;
  marker: Blob;
  questionCount: number;
  sheets: number;
}

export const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = OPTION_LETTERS.length;
export type OptionLetter = (typeof OPTION_LETTERS)[number];
