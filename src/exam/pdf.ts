/**
 * PDF generation: exam pages (questions) followed by answer-sheet pages.
 * The answer-sheet geometry is the same one emitted in template.json, so the
 * generated sheet is readable by the OMR engine.
 */
import { jsPDF } from "jspdf";
import { ExamSpec, GeneratedExam, OPTION_LETTERS, SHEET_OPTIONS } from "./types";
import {
  buildEvaluation,
  buildTemplate,
  computeSheetLayout,
  splitIntoSheets,
  GRID,
  MARKER,
  PAGE,
  SHEET,
  toPage,
} from "./layout";
import { createMarkerBlob, MARKER_PATTERN } from "./marker";
import { drawQr, encodeSheetMeta, fingerprintKey, QR_SIZE, type SheetMeta } from "./qr";

const MARGIN_X = 44;
const COL_GAP = 22;

function drawMarker(doc: jsPDF, cx: number, cy: number, radius: number): void {
  const disk = (r: number, rgb: [number, number, number]) => {
    doc.setFillColor(...rgb);
    doc.circle(cx, cy, r, "F");
  };
  disk(radius * MARKER_PATTERN.outer, [0, 0, 0]);
  disk(radius * MARKER_PATTERN.ring, [255, 255, 255]);
  disk(radius * MARKER_PATTERN.center, [0, 0, 0]);
}

function drawCornerMarkers(doc: jsPDF): void {
  const r = MARKER.size / 2;
  drawMarker(doc, MARKER.inset, MARKER.inset, r);
  drawMarker(doc, PAGE.width - MARKER.inset, MARKER.inset, r);
  drawMarker(doc, MARKER.inset, PAGE.height - MARKER.inset, r);
  drawMarker(doc, PAGE.width - MARKER.inset, PAGE.height - MARKER.inset, r);
}

function pageHeader(doc: jsPDF, spec: ExamSpec, pageNumber: number, withInstructions: boolean): number {
  doc.setTextColor(20, 20, 20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(withInstructions ? 15 : 10);
  doc.text(spec.title, MARGIN_X, withInstructions ? 64 : 56, { maxWidth: PAGE.width - MARGIN_X * 2 });

  if (!withInstructions) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`Página ${pageNumber}`, PAGE.width - MARGIN_X, 56, { align: "right" });
    return 84;
  }

  let y = 88;
  if (spec.instructions) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(70, 70, 70);
    const lines = doc.splitTextToSize(spec.instructions, PAGE.width - MARGIN_X * 2);
    doc.text(lines, MARGIN_X, y);
    y += lines.length * 11 + 10;
  }

  doc.setFontSize(9);
  doc.setTextColor(20, 20, 20);
  doc.text("Nome: ______________________________________", MARGIN_X, y);
  doc.text("Data: ____/____/______", PAGE.width - MARGIN_X, y, { align: "right" });
  return Math.max(112, y + 20);
}

function drawQuestionPages(doc: jsPDF, spec: ExamSpec): void {
  const columns = spec.questionColumns === 2 ? 2 : 1;
  const colWidth = (PAGE.width - MARGIN_X * 2 - COL_GAP * (columns - 1)) / columns;
  const bottom = PAGE.height - 48;
  let page = 1;
  let column = 0;
  let contentTop = pageHeader(doc, spec, page, true);
  let y = contentTop;

  spec.questions.forEach((question, index) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    const note = (question.correct?.length ?? 0) > 1 ? "  (marque todas as corretas)" : "";
    const questionLines = doc.splitTextToSize(`${index + 1}. ${question.text}${note}`, colWidth);

    doc.setFontSize(9);
    const optionLines: string[] = [];
    question.options.forEach((option, optionIndex) => {
      const label = OPTION_LETTERS[optionIndex] ?? String.fromCharCode(65 + optionIndex);
      optionLines.push(...doc.splitTextToSize(`${label}) ${option}`, colWidth - 14));
    });

    const height = questionLines.length * 12 + optionLines.length * 11.5 + 10;

    if (y + height > bottom) {
      column += 1;
      if (column >= columns) {
        doc.addPage();
        page += 1;
        column = 0;
        contentTop = pageHeader(doc, spec, page, false);
        y = contentTop;
      } else {
        y = contentTop;
      }
    }

    const x = MARGIN_X + column * (colWidth + COL_GAP);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(20, 20, 20);
    doc.text(questionLines[0], x, y);
    if (questionLines.length > 1) {
      doc.setFont("helvetica", "normal");
      doc.text(questionLines.slice(1), x, y + 12);
    }
    y += questionLines.length * 12;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(45, 45, 45);
    optionLines.forEach((line) => {
      doc.text(line, x + 10, y);
      y += 11.5;
    });

    y += 10;
  });
}

function drawSheetHeader(
  doc: jsPDF,
  spec: ExamSpec,
  student: string | undefined,
  sheet: { index: number; start: number; count: number },
  sheetTotal: number,
  examFingerprint: string,
): void {
  const left = toPage(24, 22);
  const textWidth = SHEET.width - 24 - QR_SIZE - 34;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(20, 20, 20);
  doc.text(spec.title, left.x, left.y, { maxWidth: textWidth });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(20, 20, 20);
  const nameLine = student ? `Aluno: ${student}` : "Aluno: ____________________________________";
  doc.text(nameLine, toPage(24, 40).x, toPage(24, 40).y, { maxWidth: textWidth });

  doc.setFontSize(7);
  doc.setTextColor(110, 110, 110);
  doc.text(
    "Preencha completamente uma única bolha por questão, com caneta escura.",
    toPage(24, 56).x,
    toPage(24, 56).y,
    { maxWidth: textWidth },
  );

  doc.setFontSize(7);
  doc.setTextColor(130, 130, 130);
  const range = `questões ${sheet.start + 1}–${sheet.start + sheet.count}`;
  const label = sheetTotal > 1
    ? `Cartão-resposta · folha ${sheet.index + 1} de ${sheetTotal} · ${range}`
    : `Cartão-resposta · folha 1 · ${range}`;
  doc.text(label, toPage(24, SHEET.height - 3).x, toPage(24, SHEET.height - 3).y);

  const meta: SheetMeta = {
    v: 1,
    s: sheet.index + 1,
    p: sheetTotal,
    e: examFingerprint,
  };
  const qr = toPage(SHEET.width - QR_SIZE - 28, 4);
  drawQr(doc, encodeSheetMeta(meta), qr.x, qr.y, QR_SIZE);
}

function drawAnswerSheet(
  doc: jsPDF,
  spec: ExamSpec,
  sheet: { index: number; start: number; count: number },
  sheetTotal: number,
  student: string | undefined,
  examFingerprint: string,
): void {
  const layout = computeSheetLayout(sheet.count);
  doc.addPage();
  drawCornerMarkers(doc);
  drawSheetHeader(doc, spec, student, sheet, sheetTotal, examFingerprint);

  doc.setDrawColor(60, 60, 60);
  doc.setLineWidth(0.6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(5.2);
  doc.setTextColor(90, 90, 90);

  layout.positions.forEach((position, questionIndex) => {
    const origin = toPage(position.x, position.y);
    const labelX = toPage(position.column * layout.columnWidth + 6, position.y + 7.4);
    doc.setFontSize(7);
    doc.setTextColor(70, 70, 70);
    doc.text(String(sheet.start + questionIndex + 1), labelX.x, labelX.y, { align: "right" });

    doc.setFontSize(5.2);
    doc.setTextColor(110, 110, 110);
    OPTION_LETTERS.slice(0, SHEET_OPTIONS).forEach((letter, optionIndex) => {
      const bx = origin.x + optionIndex * (GRID.bubble + GRID.gap);
      const cx = bx + GRID.bubble / 2;
      const cy = origin.y + GRID.bubble / 2;
      doc.circle(cx, cy, GRID.bubble / 2, "S");
      doc.text(letter, cx, cy + 1.8, { align: "center" });
    });
  });
}

export async function generateExam(spec: ExamSpec): Promise<GeneratedExam> {
  if (spec.questions.length === 0) {
    throw new Error("A prova precisa de pelo menos uma questão.");
  }

  if (spec.answerKey) {
    spec.answerKey.forEach((token, index) => {
      const optionCount = spec.questions[index].options.length;
      for (const letter of token) {
        const optionIndex = OPTION_LETTERS.indexOf(letter as (typeof OPTION_LETTERS)[number]);
        if (optionIndex < 0 || optionIndex >= optionCount) {
          throw new Error(
            `Gabarito da questão ${index + 1} inválido: '${letter}' não existe (a questão tem ${optionCount} alternativas).`,
          );
        }
      }
    });
  }

  const pages = splitIntoSheets(spec.questions.length);
  const doc = new jsPDF({
    unit: "pt",
    format: [PAGE.width, PAGE.height],
    orientation: "portrait",
    compress: true,
  });

  drawQuestionPages(doc, spec);

  const students = (spec.students ?? []).map((s) => s.trim()).filter(Boolean);
  const copies = students.length > 0 ? students.length : Math.max(1, spec.blankSheets ?? 1);
  const examFingerprint = fingerprintKey(spec.answerKey ?? []);
  for (let i = 0; i < copies; i++) {
    for (const page of pages) {
      drawAnswerSheet(doc, spec, page, pages.length, students[i], examFingerprint);
    }
  }

  const pdf = doc.output("blob");
  const firstPage = pages[0];
  const template = buildTemplate(
    Array.from({ length: firstPage.count }, () => SHEET_OPTIONS),
    computeSheetLayout(firstPage.count),
  );
  const evaluation =
    spec.answerKey && spec.answerKey.length === spec.questions.length
      ? buildEvaluation(spec.questions.length, spec.answerKey)
      : undefined;
  const marker = await createMarkerBlob();

  return {
    pdf,
    template,
    evaluation,
    marker,
    questionCount: spec.questions.length,
    sheets: copies * pages.length,
  };
}
