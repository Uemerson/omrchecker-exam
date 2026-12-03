/**
 * Text format parser for quickly writing exams.
 *
 *   # Título da prova
 *   ? Enunciado da questão 1
 *   A) alternativa
 *   B) alternativa
 *   ...
 */
import { MAX_OPTIONS, MIN_OPTIONS } from "./types";
import type { Question } from "./types";

export interface ParsedExam {
  title?: string;
  questions: Question[];
  errors: string[];
}

export function parseExamText(input: string): ParsedExam {
  const errors: string[] = [];
  let title: string | undefined;
  const questions: Question[] = [];
  let current: Question | null = null;

  const lines = input.split(/\r?\n/);
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith("#")) {
      title = line.replace(/^#+\s*/, "");
      return;
    }

    if (line.startsWith("?")) {
      current = { text: line.replace(/^\?\s*/, ""), options: [] };
      questions.push(current);
      return;
    }

    const optionMatch = /^([A-Ha-h])[).]\s*(.*)$/.exec(line);
    if (optionMatch) {
      if (!current) {
        errors.push(`Linha ${index + 1}: alternativa sem questão.`);
        return;
      }
      if (current.options.length >= MAX_OPTIONS) {
        errors.push(`Linha ${index + 1}: máximo de ${MAX_OPTIONS} alternativas por questão.`);
        return;
      }
      current.options.push(optionMatch[2].trim());
      return;
    }

    // Continuation line: append to the last option or to the question text.
    if (current) {
      if (current.options.length > 0) {
        current.options[current.options.length - 1] += ` ${line}`;
      } else {
        current.text += ` ${line}`;
      }
    } else {
      errors.push(`Linha ${index + 1}: texto fora de uma questão (use '?' para começar).`);
    }
  });

  questions.forEach((q, i) => {
    if (q.options.length < MIN_OPTIONS) {
      errors.push(`Questão ${i + 1}: precisa de pelo menos ${MIN_OPTIONS} alternativas.`);
    }
  });

  if (questions.length === 0) errors.push("Nenhuma questão encontrada (comece com '?').");

  return { title, questions, errors };
}

/** Accepts "A,B,C" or "ABCD" or one letter per line. */
export function parseAnswerKey(input: string, count?: number): string[] {
  const cleaned = input.replace(/[\s,;]+/g, "").toUpperCase();
  const letters = cleaned.split("").filter((c) => /[A-H]/.test(c));
  if (count !== undefined && letters.length !== count) {
    throw new Error(
      `Gabarito com ${letters.length} respostas, mas a prova tem ${count} questões.`,
    );
  }
  return letters;
}
