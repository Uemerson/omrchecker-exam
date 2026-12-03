/**
 * Text format for writing exams.
 *
 *   ? Quais são números primos?
 *   A) 2
 *   B) 4
 *   C) 7
 *   D) 9
 *   E) 11
 *   ! CORRETAS: A, C, E
 *
 * Lines starting with `#` are treated as comments (legacy title syntax).
 */
import { MAX_OPTIONS, MIN_OPTIONS } from "./types";
import type { Question } from "./types";

export interface ParsedExam {
  title?: string;
  questions: Question[];
  errors: string[];
}

const LETTERS = "ABCDEFGH";

export function parseExamText(input: string): ParsedExam {
  const errors: string[] = [];
  const questions: Question[] = [];
  let current: Question | null = null;

  input.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) return;

    if (line.startsWith("#")) return; // comment / legacy title

    if (line.startsWith("?")) {
      current = { text: line.replace(/^\?\s*/, ""), options: [] };
      questions.push(current);
      return;
    }

    const correctMatch = /^!\s*CORRETAS?\s*:\s*(.*)$/i.exec(line);
    if (correctMatch) {
      if (!current) {
        errors.push(`Linha ${index + 1}: "! CORRETAS" sem uma questão antes.`);
        return;
      }
      const letters = (correctMatch[1].toUpperCase().match(/[A-H]/g) ?? []).sort();
      if (letters.length === 0) {
        errors.push(`Linha ${index + 1}: nenhuma alternativa indicada em "! CORRETAS".`);
        return;
      }
      current.correct = Array.from(new Set(letters));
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

  questions.forEach((question, index) => {
    if (question.options.length < MIN_OPTIONS) {
      errors.push(`Questão ${index + 1}: precisa de pelo menos ${MIN_OPTIONS} alternativas.`);
    }
    if (question.correct) {
      const invalid = question.correct.filter(
        (letter) => LETTERS.indexOf(letter) < 0 || LETTERS.indexOf(letter) >= question.options.length,
      );
      if (invalid.length > 0) {
        errors.push(
          `Questão ${index + 1}: correta(s) ${invalid.join(", ")} não existem (a questão tem ${question.options.length} alternativas).`,
        );
      }
    }
  });

  if (questions.length === 0) errors.push("Nenhuma questão encontrada (comece com '?').");

  return { questions, errors };
}

/**
 * Accepts "A,B,C" or "A,ACE,D" — one token per question, multiple correct
 * letters inside a token (comma, pipe, plus, space or concatenated).
 * Returns the answer of each question as a sorted concatenation, e.g. "ACE".
 */
export function parseAnswerKey(input: string): string[] {
  const tokens = input
    .split(/[,;\n]+/)
    .map((token) => token.trim())
    .filter(Boolean);

  return tokens.map((token) => {
    const letters = token.toUpperCase().match(/[A-H]/g) ?? [];
    if (letters.length === 0) throw new Error(`Resposta inválida no gabarito: '${token}'`);
    return Array.from(new Set(letters)).sort().join("");
  });
}

/** Answer token for a question, e.g. "ACE". */
export function answerToken(question: Question): string | null {
  if (!question.correct || question.correct.length === 0) return null;
  return Array.from(new Set(question.correct)).sort().join("");
}

/**
 * Answer key text as typed in the corrector. Questions without `! CORRETAS`
 * become "?" so the key is still visible, along with the list of missing ones.
 */
export function buildAnswerKeyText(questions: Question[]): { text: string; missing: number[] } {
  const missing: number[] = [];
  const tokens = questions.map((question, index) => {
    const token = answerToken(question);
    if (!token) {
      missing.push(index + 1);
      return "?";
    }
    return token;
  });
  return { text: tokens.join(","), missing };
}
