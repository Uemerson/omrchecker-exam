/**
 * Constants ported from src/constants/common.py and src/schemas/constants.py.
 */

export const FIELD_LABEL_NUMBER_REGEX = /([^\d]+)(\d*)/;
export const FIELD_STRING_REGEX_GROUPS = /([^.\d]+)(\d+)\.{2,3}(\d+)/;

export const DEFAULT_SECTION_KEY = "DEFAULT";
export const BONUS_SECTION_PREFIX = "BONUS";
export const MARKING_VERDICT_TYPES = ["correct", "incorrect", "unmarked"] as const;

export type FieldType = {
  bubbleValues: string[];
  direction: "vertical" | "horizontal";
};

export const FIELD_TYPES: Record<string, FieldType> = {
  QTYPE_INT: {
    bubbleValues: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
    direction: "vertical",
  },
  QTYPE_INT_FROM_1: {
    bubbleValues: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    direction: "vertical",
  },
  QTYPE_MCQ4: { bubbleValues: ["A", "B", "C", "D"], direction: "horizontal" },
  QTYPE_MCQ5: {
    bubbleValues: ["A", "B", "C", "D", "E"],
    direction: "horizontal",
  },
  QTYPE_MCQ4_RTL: {
    bubbleValues: ["D", "C", "B", "A"],
    direction: "horizontal",
  },
  QTYPE_MCQ5_RTL: {
    bubbleValues: ["E", "D", "C", "B", "A"],
    direction: "horizontal",
  },
};

// Text/drawing constants (grayscale values used on 1-channel Mats).
export const TEXT_SIZE = 0.95;
export const CLR_BLACK = 50;
export const CLR_WHITE = 250;
export const CLR_GRAY = 130;
export const CLR_DARK_GRAY = 100;

export const GLOBAL_PAGE_THRESHOLD_WHITE = 200;
export const GLOBAL_PAGE_THRESHOLD_BLACK = 100;
