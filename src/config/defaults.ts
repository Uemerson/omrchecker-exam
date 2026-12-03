/**
 * Ported from src/defaults/config.py, src/defaults/template.py and
 * src/constants/image_processing.py.
 */
import type { TuningConfig, TemplateJson } from "../types";

export const CONFIG_DEFAULTS: TuningConfig = {
  dimensions: {
    display_height: 2480,
    display_width: 1640,
    processing_height: 820,
    processing_width: 666,
  },
  threshold_params: {
    GAMMA_LOW: 0.7,
    MIN_GAP: 30,
    MIN_JUMP: 25,
    CONFIDENT_SURPLUS: 5,
    JUMP_DELTA: 30,
    PAGE_TYPE_FOR_THRESHOLD: "white",
  },
  alignment_params: {
    auto_align: false,
    match_col: 5,
    max_steps: 20,
    stride: 1,
    thickness: 3,
  },
  pdf_params: {
    pdf_dpi: "auto",
    pdf_page: 1,
  },
  outputs: {
    show_image_level: 0,
    save_image_level: 0,
    save_detections: true,
    filter_out_multimarked_files: false,
  },
};

export const TEMPLATE_DEFAULTS: Partial<TemplateJson> = {
  preProcessors: [],
  emptyValue: "",
  customLabels: {},
  outputColumns: [],
};

/** src/constants/image_processing.py */
export const IMAGE_PROCESSING = {
  DEFAULT_WHITE_COLOR: 255,
  DEFAULT_BLACK_COLOR: 0,
  DEFAULT_NORMALIZE_PARAMS: { alpha: 0, beta: 255 },
  DEFAULT_LINE_WIDTH: 2,
  DEFAULT_CONTOUR_COLOR: 0,
  DEFAULT_CONTOUR_LINE_WIDTH: 2,
  DEFAULT_CONTOUR_FILL_COLOR: 255,
  DEFAULT_CONTOUR_FILL_WIDTH: 10,
  DEFAULT_BORDER_REMOVE: 5,

  DEFAULT_GAUSSIAN_BLUR_PARAMS_MARKER: { kernel_size: [5, 5], sigma_x: 0 },

  MIN_PAGE_AREA_THRESHOLD: 80000,
  MAX_COSINE_THRESHOLD: 0.35,
  DEFAULT_GAUSSIAN_BLUR_KERNEL: [3, 3],
  PAGE_THRESHOLD_PARAMS: { threshold_value: 200, max_pixel_value: 255 },
  CANNY_PARAMS: { lower_threshold: 185, upper_threshold: 55 },
  APPROX_POLY_EPSILON_FACTOR: 0.025,

  QUADRANT_DIVISION: { height_factor: 3, width_factor: 2 },
  MARKER_RECTANGLE_COLOR: 150,
  ERODE_RECT_COLOR: 50,
  NORMAL_RECT_COLOR: 155,
  EROSION_PARAMS: { kernel_size: [5, 5], iterations: 5 },

  DEFAULT_MAX_FEATURES: 500,
  DEFAULT_GOOD_MATCH_PERCENT: 0.15,

  DEFAULT_MEDIAN_BLUR_KERNEL_SIZE: 5,
  DEFAULT_GAUSSIAN_BLUR_PARAMS: { kernel_size: [3, 3], sigma_x: 0 },
} as const;

/** Deep merge mirroring OMRChecker's OVERRIDE_MERGER (dicts merge, everything else overrides). */
export function deepMerge<T>(base: T, override: unknown): T {
  if (
    typeof base !== "object" ||
    base === null ||
    Array.isArray(base) ||
    typeof override !== "object" ||
    override === null ||
    Array.isArray(override)
  ) {
    return (override === undefined ? base : override) as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
    out[key] = deepMerge((base as Record<string, unknown>)[key], value);
  }
  return out as T;
}

export function withConfigDefaults(partial: Partial<TuningConfig> | undefined): TuningConfig {
  return deepMerge(structuredClone(CONFIG_DEFAULTS), partial ?? {});
}

export function withTemplateDefaults(partial: Partial<TemplateJson>): TemplateJson {
  return deepMerge(structuredClone(TEMPLATE_DEFAULTS), partial) as TemplateJson;
}
