/**
 * Answer-sheet geometry. The coordinate system is the rectangle delimited by
 * the four corner markers (what CropOnMarkers warps to), so the generated
 * template.json is independent of paper margins and scanning resolution.
 */
import type { TemplateJson } from "../types";
import { OPTION_LETTERS, SHEET_OPTIONS } from "./types";

export const PAGE = { width: 595, height: 842 }; // A4 in points
export const MARKER = { inset: 42, size: 34 }; // centre inset / side, in points
export const SHEET = {
  width: PAGE.width - MARKER.inset * 2, // 511
  height: PAGE.height - MARKER.inset * 2, // 758
};

export const GRID = {
  header: 88,
  rowHeight: 13,
  bubble: 10,
  gap: 3.5,
  numberOffset: 26,
  bottomPadding: 12,
};

export function bubbleRowWidth(optionCount: number): number {
  return GRID.bubble * optionCount + GRID.gap * (optionCount - 1);
}

export interface SheetLayout {
  columns: number;
  rowsPerColumn: number;
  capacity: number;
  columnWidth: number;
  /** bubble top-left per question, in sheet coordinates */
  positions: { x: number; y: number; column: number; row: number }[];
}

/** Rows available in one column of a single sheet. */
export const ROWS_PER_COLUMN = Math.floor(
  (SHEET.height - GRID.header - GRID.bottomPadding) / GRID.rowHeight,
);
/** Hard limit of one answer sheet (5 columns × 50 rows). */
export const QUESTIONS_PER_SHEET = ROWS_PER_COLUMN * 5;

/** Splits an exam into answer sheets of at most QUESTIONS_PER_SHEET. */
export function splitIntoSheets(questionCount: number): { index: number; start: number; count: number }[] {
  const sheets: { index: number; start: number; count: number }[] = [];
  for (let start = 0, index = 0; start < questionCount; start += QUESTIONS_PER_SHEET, index++) {
    sheets.push({ index, start, count: Math.min(QUESTIONS_PER_SHEET, questionCount - start) });
  }
  return sheets;
}

export function computeSheetLayout(questionCount: number): SheetLayout {
  const maxRows = ROWS_PER_COLUMN;
  const columns =
    questionCount <= maxRows * 2 ? 2
    : questionCount <= maxRows * 3 ? 3
    : questionCount <= maxRows * 4 ? 4
    : 5;
  const capacity = maxRows * columns;
  if (questionCount > QUESTIONS_PER_SHEET) {
    throw new Error(
      `Uma folha comporta até ${QUESTIONS_PER_SHEET} questões, mas foram pedidas ${questionCount} nesta folha.`,
    );
  }
  if (questionCount > capacity) {
    throw new Error(
      `A prova tem ${questionCount} questões, mas o cartão comporta até ${capacity}.`,
    );
  }
  // Spread questions evenly so a short exam does not crowd the first column.
  const rowsPerColumn = Math.ceil(questionCount / columns);
  const columnWidth = SHEET.width / columns;
  const positions = Array.from({ length: questionCount }, (_, i) => {
    const column = Math.min(columns - 1, Math.floor(i / rowsPerColumn));
    const row = i % rowsPerColumn;
    return {
      column,
      row,
      x: column * columnWidth + GRID.numberOffset,
      y: GRID.header + row * GRID.rowHeight,
    };
  });
  return { columns, rowsPerColumn, capacity, columnWidth, positions };
}

export function buildTemplate(optionCounts: number[], layout: SheetLayout): TemplateJson {
  const fieldBlocks: Record<string, any> = {};
  // Uniform layout: every row has the same bubbles, so the reader needs no metadata.
  optionCounts.forEach((_optionCount, index) => {
    const position = layout.positions[index];
    fieldBlocks[`Q${index + 1}`] = {
      fieldLabels: [`q${index + 1}`],
      bubbleValues: OPTION_LETTERS.slice(0, SHEET_OPTIONS),
      bubblesGap: GRID.bubble + GRID.gap,
      labelsGap: GRID.rowHeight,
      origin: [position.x, position.y],
      direction: "horizontal",
    };
  });
  const questionCount = optionCounts.length;

  return {
    pageDimensions: [SHEET.width, SHEET.height],
    bubbleDimensions: [GRID.bubble, GRID.bubble],
    preProcessors: [
      {
        name: "CropOnMarkers",
        options: {
          relativePath: "marker.png",
          sheetToMarkerWidthRatio: Math.round(PAGE.width / MARKER.size),
        },
      },
    ],
    customLabels: {},
    fieldBlocks,
    outputColumns: Array.from({ length: questionCount }, (_, i) => `q${i + 1}`),
    emptyValue: "",
  } as unknown as TemplateJson;
}

export function buildEvaluation(
  questionCount: number,
  answerKey: string[],
  maxScore?: number,
): unknown {
  const total = maxScore && maxScore > 0 ? maxScore : questionCount;
  const perQuestion = questionCount > 0 ? total / questionCount : 0;
  return {
    source_type: "custom",
    options: {
      questions_in_order: Array.from({ length: questionCount }, (_, i) => `q${i + 1}`),
      answers_in_order: answerKey,
      should_explain_scoring: true,
    },
    marking_schemes: {
      DEFAULT: { correct: perQuestion, incorrect: 0, unmarked: 0 },
    },
  };
}

/** Sheet coordinate -> PDF page coordinate. */
export function toPage(x: number, y: number): { x: number; y: number } {
  return { x: x + MARKER.inset, y: y + MARKER.inset };
}
