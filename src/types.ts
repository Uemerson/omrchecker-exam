/**
 * Type model mirroring OMRChecker's JSON schemas and tuning config.
 * Source: https://github.com/Udayraj123/OMRChecker
 */

/** OpenCV.js namespace (loosely typed on purpose: the shipped .d.ts is incomplete). */
export type Cv = any;
/** OpenCV.js Mat. */
export type Mat = any;

export interface DimensionsConfig {
  display_height: number;
  display_width: number;
  processing_height: number;
  processing_width: number;
}

export interface ThresholdParams {
  GAMMA_LOW: number;
  MIN_GAP: number;
  MIN_JUMP: number;
  CONFIDENT_SURPLUS: number;
  JUMP_DELTA: number;
  PAGE_TYPE_FOR_THRESHOLD: "white" | "black" | string;
}

export interface AlignmentParams {
  auto_align: boolean;
  match_col: number;
  max_steps: number;
  stride: number;
  thickness: number;
}

export interface PdfParams {
  pdf_dpi: number | "auto";
  pdf_page: number | string | (number | string)[] | null;
}

export interface OutputParams {
  show_image_level: number;
  save_image_level: number;
  save_detections: boolean;
  filter_out_multimarked_files: boolean;
}

export interface TuningConfig {
  dimensions: DimensionsConfig;
  threshold_params: ThresholdParams;
  alignment_params: AlignmentParams;
  pdf_params: PdfParams;
  outputs: OutputParams;
}

export interface TemplateJson {
  pageDimensions: [number, number];
  bubbleDimensions: [number, number];
  bubbleValues?: string[];
  bubblesGap?: number;
  direction?: "vertical" | "horizontal";
  fieldType?: string;
  fieldLabels?: string[];
  labelsGap?: number;
  origin?: [number, number];
  emptyValue?: string;
  bubbleDimensionsOverride?: [number, number];
  customLabels: Record<string, string[]>;
  outputColumns: string[];
  fieldBlocks: Record<string, FieldBlockJson>;
  preProcessors: PreProcessorJson[];
  options?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface FieldBlockJson {
  fieldType?: string;
  fieldLabels: string[];
  bubbleValues?: string[];
  bubblesGap?: number;
  labelsGap?: number;
  direction?: "vertical" | "horizontal";
  origin: [number, number];
  bubbleDimensions?: [number, number];
  emptyValue?: string;
  [key: string]: unknown;
}

export interface PreProcessorJson {
  name: string;
  options?: Record<string, unknown>;
}

export interface EvaluationJson {
  source_type?: "custom" | "csv";
  options: {
    questions_in_order?: string[];
    answers_in_order?: unknown[];
    should_explain_scoring?: boolean;
    enable_evaluation_table_to_csv?: boolean;
    answer_key_csv_path?: string;
    answer_key_image_path?: string;
  };
  marking_schemes: Record<string, MarkingSchemeJson>;
  [key: string]: unknown;
}

export interface MarkingSchemeJson {
  marking: Record<string, number | string>;
  questions?: string[];
}

export type AnswerItem =
  | string
  | string[]
  | [string, number | string][];

export interface OmrResponse {
  [fieldLabel: string]: string;
}

export interface OmrReadResult {
  /** Raw per-field responses (before custom label concatenation). */
  response: OmrResponse;
  /** Annotated image (bubbles drawn). Owned by the caller: remember to `.delete()`. */
  finalMarked: Mat;
  /** True when at least one field had more than one bubble marked. */
  multiMarked: boolean;
  /** Always false, mirrors the upstream behaviour. */
  multiRoll: boolean;
}

export interface ProcessResult extends OmrReadResult {
  /** Concatenated response (custom labels resolved). */
  concatenated: OmrResponse;
  /** Score, when an evaluation config is provided. */
  score?: number;
  /** Human readable evaluation rows, when explanation is enabled. */
  explanation?: string[][];
  /** Pre-processing failure, e.g. markers not found. */
  error?: string;
}
