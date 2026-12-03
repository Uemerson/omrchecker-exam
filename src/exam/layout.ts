/**
 * Answer-sheet geometry. The coordinate system is the rectangle delimited by
 * the four corner markers (what CropOnMarkers warps to), so the generated
 * template.json is independent of paper margins and scanning resolution.
 */
import type { TemplateJson } from "../types";
import { OPTION_LETTERS } from "./types";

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

export const BUBBLE_ROW_WIDTH =
  GRID.bubble * OPTION_LETTERS.length + GRID.gap * (OPTION_LETTERS.length - 1);

export interface SheetLayout {
  columns: number;
  rowsPerColumn: number;
  capacity: number;
  columnWidth: number;
  /** bubble top-left per question, in sheet coordinates */
  positions: { x: number; y: number; column: number; row: number }[];
}

export function computeSheetLayout(questionCount: number): SheetLayout {
  const maxRows = Math.floor(
    (SHEET.height - GRID.header - GRID.bottomPadding) / GRID.rowHeight,
  );
  const columns = questionCount <= maxRows * 2 ? 2 : 3;
  const capacity = maxRows * columns;
  if (questionCount > capacity) {
    throw new Error(
      `A prova tem ${questionCount} questões, mas o cartão comporta até ${capacity}. Divida em mais de uma prova.`,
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

export function buildTemplate(questionCount: number, layout: SheetLayout): TemplateJson {
  const fieldBlocks: Record<string, any> = {};
  for (let c = 0; c < layout.columns; c++) {
    const start = c * layout.rowsPerColumn;
    const end = Math.min(start + layout.rowsPerColumn, questionCount);
    if (start >= end) continue;
    const labels = Array.from({ length: end - start }, (_, i) => `q${start + i + 1}`);
    fieldBlocks[`Block_${c + 1}`] = {
      fieldType: "QTYPE_MCQ5",
      fieldLabels: labels,
      bubblesGap: GRID.bubble + GRID.gap,
      labelsGap: GRID.rowHeight,
      origin: [c * layout.columnWidth + GRID.numberOffset, GRID.header],
      direction: "horizontal",
    };
  }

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

export function buildEvaluation(questionCount: number, answerKey: string[]): unknown {
  return {
    source_type: "custom",
    options: {
      questions_in_order: Array.from({ length: questionCount }, (_, i) => `q${i + 1}`),
      answers_in_order: answerKey,
      should_explain_scoring: true,
    },
    marking_schemes: {
      DEFAULT: { correct: 1, incorrect: 0, unmarked: 0 },
    },
  };
}

/** Sheet coordinate -> PDF page coordinate. */
export function toPage(x: number, y: number): { x: number; y: number } {
  return { x: x + MARKER.inset, y: y + MARKER.inset };
}
