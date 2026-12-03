import "./styles.css";
import { loadOpenCV } from "./opencv";
import { OmrEngine } from "./engine";
import { sourceToGrayMat, matToCanvas, matToDataUrl } from "./adapters/browser-image";
import {
  buildAnswerKeyText,
  buildEvaluation,
  buildTemplateFromCounts,
  computeSheetLayout,
  createMarkerBlob,
  decodeSheetMeta,
  generateExam,
  parseAnswerKey,
  parseExamText,
  type SheetMeta,
} from "./exam";
import { loadAnswerKey, loadStoredExam, saveAnswerKey, saveStoredExam } from "./exam/store";
import type { GeneratedExam } from "./exam";
import type { Cv, Mat, ProcessResult, TemplateJson } from "./types";

const SAMPLES = [
  {
    id: "sample5",
    label: "Sample 5 (marker + evaluation)",
    image: "samples/sample5/ScanBatch1/camscanner-1.jpg",
  },
  {
    id: "sample4",
    label: "Sample 4 (evaluation, sem marker)",
    image: "samples/sample4/IMG_20201116_143512.jpg",
  },
  {
    id: "sample1",
    label: "Sample 1 (foto de celular)",
    image: "samples/sample1/MobileCamera/sheet1.jpg",
  },
] as const;

const DEFAULT_QUESTIONS = `? Quais são números primos?
A) 2
B) 4
C) 7
D) 9
E) 11
! CORRETAS: A, C, E
? Qual é a capital do Brasil?
A) Rio de Janeiro
B) São Paulo
C) Brasília
D) Salvador
E) Recife
! CORRETAS: C
? Quanto é 7 x 8?
A) 54
B) 56
C) 48
D) 64
E) 42
! CORRETAS: B`;

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

interface State {
  cv?: Cv;
  engine?: OmrEngine;
  pendingImage?: Blob | string;
  pendingName?: string;
  /** True when a sample / third-party template replaced the platform sheet. */
  override?: boolean;
}

const state: State = {};

function status(message: string, kind: "ok" | "err" | "warn" | "" = "") {
  const el = document.querySelector("#status");
  if (!el) return;
  el.textContent = message;
  el.className = `status ${kind}`;
}

function examStatus(message: string, kind: "ok" | "err" | "warn" | "" = "") {
  const el = document.querySelector("#exam-status");
  if (!el) return;
  el.textContent = message;
  el.className = `status ${kind}`;
}

function setSheetLabel(text: string, kind: "ok" | "warn" = "ok") {
  const el = document.querySelector("#current-exam");
  if (!el) return;
  el.textContent = text;
  el.className = `current-exam ${kind}`;
}

function showTab(name: "generate" | "correct") {
  document.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === name);
  });
  document.querySelector("#panel-generate")?.classList.toggle("hidden", name !== "generate");
  document.querySelector("#panel-correct")?.classList.toggle("hidden", name !== "correct");
}

function slugify(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "prova"
  );
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// --- Generator tab ---------------------------------------------------------

interface ExamFormValues {
  title: string;
  instructions: string;
  questions: string;
  students: string;
  answerKey: string;
  blankSheets: number;
}

function readForm(): ExamFormValues {
  return {
    title: ($("#exam-title") as HTMLInputElement).value,
    instructions: ($("#exam-instructions") as HTMLTextAreaElement).value,
    questions: ($("#exam-questions") as HTMLTextAreaElement).value,
    students: "",
    answerKey: "",
    blankSheets: 1,
  };
}

function fillForm(values: ExamFormValues) {
  ($("#exam-title") as HTMLInputElement).value = values.title;
  ($("#exam-instructions") as HTMLTextAreaElement).value = values.instructions;
  ($("#exam-questions") as HTMLTextAreaElement).value = values.questions;
}

async function buildExamFromForm(
  values: ExamFormValues,
): Promise<{ result: GeneratedExam; keyText: string; missing: number[] }> {
  const parsed = parseExamText(values.questions);
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors.slice(0, 3).join(" "));
  }
  const title = (values.title || "Prova").trim();
  const students = values.students
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Key: typed (advanced/test) or derived from the "! CORRETAS:" lines.
  let keyText = values.answerKey.trim();
  let missing: number[] = [];
  if (!keyText) {
    const derived = buildAnswerKeyText(parsed.questions);
    keyText = derived.text;
    missing = derived.missing;
  }

  const incomplete = !keyText || keyText.includes("?");
  let answerKey: string[] | undefined;
  if (!incomplete) {
    answerKey = parseAnswerKey(keyText);
    if (answerKey.length !== parsed.questions.length) {
      throw new Error(
        `Gabarito tem ${answerKey.length} respostas, mas a prova tem ${parsed.questions.length} questões.`,
      );
    }
  }

  const result = await generateExam({
    title,
    instructions: values.instructions.trim() || undefined,
    questions: parsed.questions,
    students,
    blankSheets: values.blankSheets,
    answerKey,
  });
  return { result, keyText, missing };
}

function prefillCorrection(questionCount: number, keyText: string) {
  if (keyText) {
    ($("#key-input") as HTMLInputElement).value = keyText;
    saveAnswerKey(keyText);
  }
  ($("#qcount-input") as HTMLInputElement).value = String(questionCount);
  refreshRunState();
}

async function onGenerateExam() {
  if (!state.cv) {
    examStatus("Aguarde o OpenCV carregar.", "err");
    return;
  }
  const button = $("#exam-generate") as HTMLButtonElement;
  button.disabled = true;
  examStatus("Gerando PDF...");
  try {
    const values = readForm();
    const { result, keyText, missing } = await buildExamFromForm(values);
    downloadBlob(result.pdf, `${slugify(values.title || "prova")}.pdf`);
    saveStoredExam(values);
    state.override = false;

    const box = $("#gabarito-box") as HTMLElement;
    const out = $("#gabarito-out") as HTMLTextAreaElement;
    out.value = keyText || "";
    box.classList.remove("hidden");
    if (missing.length > 0) {
      examStatus(
        `Gabarito incompleto: falta "! CORRETAS" nas questões ${missing.join(", ")}.`,
        "warn",
      );
    } else {
      prefillCorrection(result.questionCount, keyText);
      examStatus(
        `PDF gerado: ${result.questionCount} questões, ${result.sheets} cartão(ões). Gabarito gerado abaixo.`,
        "ok",
      );
    }
  } catch (error) {
    examStatus((error as Error).message, "err");
    console.error(error);
  } finally {
    button.disabled = false;
  }
}

// --- Correction tab --------------------------------------------------------

function refreshRunState() {
  const runButton = document.querySelector("#run") as HTMLButtonElement | null;
  if (runButton) runButton.disabled = !state.cv;
}

/**
 * The reader builds its own template from the answer key (or question count),
 * so it never depends on the generator having run in this session.
 */
async function processorEngine(meta: SheetMeta | null): Promise<OmrEngine> {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");

  // Third-party template loaded in the advanced section wins.
  if (state.override && state.engine) return state.engine;

  const keyText = ($("#key-input") as HTMLInputElement).value.trim();
  const countText = ($("#qcount-input") as HTMLInputElement).value.trim();
  const key = keyText ? parseAnswerKey(keyText) : undefined;

  let questionCount: number;
  let optionCounts: number[];
  let source: string;

  if (meta) {
    questionCount = meta.n;
    optionCounts = meta.o;
    source = "QR do cartão";
  } else {
    questionCount = key?.length ?? parseInt(countText, 10);
    if (!questionCount || !Number.isFinite(questionCount) || questionCount < 1) {
      throw new Error(
        "Não consegui ler o QR do cartão. Informe o gabarito (ou o número de questões).",
      );
    }
    optionCounts = Array.from({ length: questionCount }, () => 5);
    source = "layout padrão (5 alternativas)";
  }

  const template = buildTemplateFromCounts(optionCounts);
  const marker = await createMarkerBlob();

  let evaluation: unknown;
  let keyWarning = "";
  if (key) {
    if (key.length === questionCount) {
      evaluation = buildEvaluation(questionCount, key);
      saveAnswerKey(keyText);
    } else {
      keyWarning = ` Gabarito tem ${key.length} respostas, cartão tem ${questionCount}: não vou dar nota.`;
    }
  }

  state.engine = await OmrEngine.create({
    cv,
    template: template as unknown as TemplateJson,
    evaluation: evaluation as any,
    resolveAsset: () => sourceToGrayMat(cv, marker),
  });
  setSheetLabel(
    `Cartão de ${questionCount} questão(ões) · ${source}${key && !keyWarning ? " · com gabarito" : ""}${keyWarning}`,
    keyWarning ? "warn" : "ok",
  );
  return state.engine;
}

function renderResult(result: ProcessResult) {
  const cv = state.cv!;
  const output = $("#output");
  const scoreEl = $("#score");
  const tableWrap = $("#explanation");

  if (result.error) {
    status(result.error, "err");
  } else {
    const multi = result.multiMarked ? " · atenção: campo com múltiplas marcações" : "";
    status(
      `OK — ${Object.keys(result.concatenated).length} campos lidos${multi}`,
      result.multiMarked ? "warn" : "ok",
    );
  }

  const canvas = $("#result") as HTMLCanvasElement;
  if (result.finalMarked && !result.finalMarked.empty()) {
    matToCanvas(cv, result.finalMarked, canvas);
    canvas.classList.remove("hidden");
  }

  scoreEl.textContent = result.score !== undefined ? `Nota: ${result.score}` : "";
  scoreEl.classList.toggle("hidden", result.score === undefined);

  output.textContent = JSON.stringify(
    {
      concatenated: result.concatenated,
      response: result.response,
      multiMarked: result.multiMarked,
      score: result.score,
      error: result.error,
    },
    null,
    2,
  );

  tableWrap.innerHTML = "";
  if (result.explanation && result.explanation.length > 0) {
    const table = document.createElement("table");
    const header = ["Q", "Marcado", "Gabarito", "Veredito", "Delta", "Score", "Seção"];
    const thead = document.createElement("thead");
    const tr = document.createElement("tr");
    header.forEach((h) => {
      const th = document.createElement("th");
      th.textContent = h;
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (const row of result.explanation) {
      const trb = document.createElement("tr");
      row.forEach((cell) => {
        const td = document.createElement("td");
        td.textContent = cell;
        trb.appendChild(td);
      });
      tbody.appendChild(trb);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }
}

async function processPending() {
  if (!state.pendingImage) {
    status("Escolha a foto do cartão primeiro.", "err");
    return;
  }
  const runBtn = $("#run") as HTMLButtonElement;
  runBtn.disabled = true;
  status("Processando...");
  const started = performance.now();
  const cv = state.cv!;
  const mat = await sourceToGrayMat(cv, state.pendingImage, 2400);
  try {
    let meta: SheetMeta | null = null;
    if (!state.override) {
      try {
        meta = decodeSheetMeta(cv, mat);
      } catch (error) {
        console.warn("[omr] QR decode failed", error);
      }
    }
    const engine = await processorEngine(meta);
    const result = engine.processMat(mat, state.pendingName ?? "omr");
    renderResult(result);
    (window as any).__result = result.concatenated;
    (window as any).__score = result.score;
    (window as any).__debug = (engine as any).imageInstanceOps.lastDebug;
    (window as any).__png =
      result.finalMarked && !result.finalMarked.empty()
        ? matToDataUrl((engine as any).cv, result.finalMarked)
        : null;
    result.finalMarked?.delete();
    console.log("RESULT", JSON.stringify(result.concatenated));
    status(
      `${result.error ? "Falhou" : "Processado"} em ${Math.round(performance.now() - started)} ms`,
      result.error ? "err" : "ok",
    );
  } catch (error) {
    status((error as Error).message, "err");
    console.error(error);
  } finally {
    mat.delete();
    refreshRunState();
  }
}

// --- Advanced (samples / third-party templates) ----------------------------

async function buildSampleEngine(sampleId: string): Promise<void> {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");
  const base = `samples/${sampleId}`;
  const template = await fetchJson<TemplateJson>(`${base}/template.json`);
  if (!template) throw new Error(`template.json não encontrado em ${base}`);
  const config = await fetchJson<Record<string, unknown>>(`${base}/config.json`);
  const evaluation = await fetchJson<Record<string, unknown>>(`${base}/evaluation.json`);

  state.engine = await OmrEngine.create({
    cv,
    template,
    config: config as any,
    evaluation: evaluation as any,
    relativeDir: base,
    resolveAsset: (path) => sourceToGrayMat(cv, `${base}/${path}`),
  });
}

async function fetchJson<T>(url: string): Promise<T | undefined> {
  const res = await fetch(url);
  if (!res.ok) return undefined;
  return (await res.json()) as T;
}

// --- UI --------------------------------------------------------------------

function buildUi() {
  const app = $("#app");
  app.innerHTML = `
    <header>
      <h1>OMRChecker JS</h1>
      <p>Gerar prova e corrigir cartão-resposta no navegador.</p>
    </header>
    <nav class="tabs">
      <button class="tab active" data-tab="generate">1 · Gerar prova</button>
      <button class="tab" data-tab="correct">2 · Corrigir cartão</button>
    </nav>
    <main>
      <section class="tab-panel" id="panel-generate">
        <section class="panel">
          <h2>Dados da prova</h2>
          <label class="field">Título <input id="exam-title" placeholder="Prova de História — 1º bimestre"></label>
          <label class="field">Instruções (opcional) <textarea id="exam-instructions" rows="2" placeholder="Leia com atenção e marque uma única bolha por questão."></textarea></label>
          <label class="field">Questões <textarea id="exam-questions" rows="12" spellcheck="false"></textarea></label>
          <div class="row">
            <button id="exam-generate">Gerar PDF</button>
          </div>
          <div id="gabarito-box" class="hidden">
            <label class="field">Gabarito gerado (copie para a aba “Corrigir cartão”)
              <textarea id="gabarito-out" rows="2" spellcheck="false"></textarea>
            </label>
            <div class="row">
              <button id="gabarito-copy" class="ghost">Copiar gabarito</button>
            </div>
          </div>
          <div class="status" id="exam-status"></div>
        </section>
      </section>

      <section class="tab-panel hidden" id="panel-correct">
        <div class="correct-grid">
          <div>
            <section class="panel">
              <h2>Cartão-resposta</h2>
              <label class="field">Gabarito <input id="key-input" placeholder="A,B,C,D,E,A,B,C,D,E..."></label>
              <p class="hint">O cartão traz a própria geometria no QR — o gabarito serve só para calcular a nota.</p>
              <label class="field">Número de questões (só se o QR não for lido) <input id="qcount-input" type="number" min="1" placeholder="10"></label>
              <label class="file">foto do cartão <input type="file" id="f-image" accept="image/*"></label>
              <label class="file">câmera <input type="file" id="f-camera" accept="image/*" capture="environment"></label>
              <div class="row">
                <button id="run" disabled>Processar</button>
              </div>
              <div class="current-exam" id="current-exam">Envie a foto do cartão para começar.</div>
              <div class="status" id="status">Carregando OpenCV.js (~10 MB)...</div>
            </section>

          </div>

          <div>
            <section class="panel">
              <h2>Resultado</h2>
              <div class="score hidden" id="score"></div>
              <div id="explanation"></div>
              <canvas id="result" class="hidden"></canvas>
              <pre id="output">—</pre>
            </section>
          </div>
        </div>
      </section>
    </main>
  `;

  ($("#exam-questions") as HTMLTextAreaElement).value = DEFAULT_QUESTIONS;

  document.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
    button.onclick = () => showTab(button.dataset.tab as "generate" | "correct");
  });

  ($("#exam-generate") as HTMLButtonElement).onclick = () => void onGenerateExam();

  ($("#gabarito-copy") as HTMLButtonElement).onclick = async () => {
    const out = $("#gabarito-out") as HTMLTextAreaElement;
    if (!out.value.trim()) return;
    try {
      await navigator.clipboard.writeText(out.value.trim());
    } catch {
      out.select();
      document.execCommand("copy");
    }
    examStatus("Gabarito copiado.", "ok");
  };

  const keyInput = $("#key-input") as HTMLInputElement;
  keyInput.oninput = () => {
    state.override = false;
  };

  const setImage = (file: File | undefined) => {
    if (!file) return;
    state.pendingImage = file;
    state.pendingName = file.name;
  };
  ($("#f-image") as HTMLInputElement).onchange = (e) =>
    setImage((e.target as HTMLInputElement).files?.[0]);
  ($("#f-camera") as HTMLInputElement).onchange = (e) =>
    setImage((e.target as HTMLInputElement).files?.[0]);

  ($("#run") as HTMLButtonElement).onclick = () => void processPending();

  // Test hook: runs one of the original OMRChecker samples through the engine.
  (window as any).__runSample = async (id: string) => {
    await buildSampleEngine(id);
    state.override = true;
    const sample = SAMPLES.find((entry) => entry.id === id);
    if (!sample) throw new Error(`Unknown sample '${id}'`);
    const cv = state.cv!;
    const mat = await sourceToGrayMat(cv, sample.image, 2400);
    try {
      const result = state.engine!.processMat(mat, id);
      (window as any).__result = result.concatenated;
      (window as any).__score = result.score;
      return {
        result: result.concatenated,
        score: result.score,
        multiMarked: result.multiMarked,
      };
    } finally {
      mat.delete();
    }
  };

  // Test hook: same pipeline as the button, without the download.
  (window as any).__generateExam = async (values: Partial<ExamFormValues> = {}) => {
    const merged: ExamFormValues = {
      title: values.title ?? "Prova",
      instructions: values.instructions ?? "",
      questions: values.questions ?? DEFAULT_QUESTIONS,
      students: values.students ?? "",
      answerKey: values.answerKey ?? "",
      blankSheets: values.blankSheets ?? 1,
    };
    const { result, keyText, missing } = await buildExamFromForm(merged);
    if (missing.length === 0) prefillCorrection(result.questionCount, keyText);
    state.override = false;
    const layout = computeSheetLayout(result.questionCount);
    return {
      pdfBase64: await blobToBase64(result.pdf),
      markerBase64: await blobToBase64(result.marker),
      template: result.template,
      evaluation: result.evaluation,
      questionCount: result.questionCount,
      sheets: result.sheets,
      keyText,
      missing,
      layout: {
        columns: layout.columns,
        rowsPerColumn: layout.rowsPerColumn,
        columnWidth: layout.columnWidth,
        positions: layout.positions,
      },
    };
  };
}

async function main() {
  buildUi();
  try {
    state.cv = await loadOpenCV();
    (window as any).__cvReady = true;
    status("OpenCV pronto. Envie a foto do cartão.", "ok");

    const stored = loadStoredExam();
    if (stored) {
      fillForm(stored);
      examStatus("Última prova restaurada no formulário.", "ok");
    }

    const key = loadAnswerKey();
    if (key) ($("#key-input") as HTMLInputElement).value = key;
    refreshRunState();
  } catch (error) {
    status(`Falha ao carregar OpenCV.js: ${(error as Error).message}`, "err");
    console.error(error);
  }
}

void main();

export type { Mat };
