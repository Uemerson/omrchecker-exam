import "./styles.css";
import { loadOpenCV } from "./opencv";
import { OmrEngine } from "./engine";
import { sourceToGrayMat, matToDataUrl } from "./adapters/browser-image";
import {
  buildAnswerKeyText,
  buildEvaluation,
  buildTemplateFromCounts,
  computeSheetLayout,
  QUESTIONS_PER_SHEET,
  splitIntoSheets,
  createMarkerBlob,
  generateExam,
  parseAnswerKey,
  parseExamText,
} from "./exam";
import {
  loadAnswerKey,
  loadMaxScore,
  loadStoredExam,
  saveAnswerKey,
  saveMaxScore,
  saveStoredExam,
} from "./exam/store";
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

const EXAMPLE_QUESTIONS = `? Qual é a capital da Alemanha?
A) Viena
B) Berlim
C) Munique
D) Frankfurt
E) Hamburgo
! CORRETAS: B

? Quais são os números ímpares?
A) 3
B) 8
C) 11
D) 14
E) 17
! CORRETAS: A, C, E

? Quanto é 18 x 5?
A) 80
B) 85
C) 90
D) 95
E) 100
! CORRETAS: C

? Qual é o maior animal do planeta?
A) Elefante africano
B) Tubarão-branco
C) Baleia-azul
D) Girafa
E) Orca
! CORRETAS: C

? Quais são países da América do Sul?
A) Peru
B) México
C) Uruguai
D) Colômbia
E) Espanha
! CORRETAS: A, C, D

? Qual é a capital do Canadá?
A) Toronto
B) Vancouver
C) Montreal
D) Ottawa
E) Quebec
! CORRETAS: D

? Quanto é 144 dividido por 8?
A) 16
B) 18
C) 20
D) 22
E) 24
! CORRETAS: B

? Quem escreveu O Pequeno Príncipe?
A) Victor Hugo
B) Antoine de Saint-Exupéry
C) Júlio Verne
D) Charles Dickens
E) Machado de Assis
! CORRETAS: B

? Quais destes são continentes?
A) África
B) Groenlândia
C) Europa
D) Ásia
E) Caribe
! CORRETAS: A, C, D

? Qual é o símbolo químico da prata?
A) Au
B) Ag
C) Pt
D) Pb
E) Fe
! CORRETAS: B
`;

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

interface State {
  cv?: Cv;
  engine?: OmrEngine;
  pendingImages?: File[];
  busy?: boolean;
  /** True when a sample / third-party template replaced the platform sheet. */
  override?: boolean;
  lastMaxScore?: number;
  lastChunk?: number;
  currentSheet?: { index: number; score: number; max: number };
  sheetScores?: Map<number, { score: number; max: number }>;
  history?: DisplayEntry[];
  historyIndex?: number;
}

interface DisplayEntry {
  sheet: number;
  start: number;
  png: string | null;
  score?: number;
  max?: number;
  concatenated: Record<string, string>;
  response: Record<string, string>;
  multiMarked: boolean;
  error?: string;
  explanation?: string[][];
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
  questionColumns: 1 | 2;
}

function readForm(): ExamFormValues {
  return {
    title: ($("#exam-title") as HTMLInputElement).value,
    instructions: ($("#exam-instructions") as HTMLTextAreaElement).value,
    questions: ($("#exam-questions") as HTMLTextAreaElement).value,
    students: "",
    answerKey: "",
    blankSheets: 1,
    questionColumns: ($("#exam-columns") as HTMLSelectElement).value === "2" ? 2 : 1,
  };
}

function fillForm(values: {
  title: string;
  instructions: string;
  questions: string;
  questionColumns?: 1 | 2;
}) {
  ($("#exam-title") as HTMLInputElement).value = values.title;
  ($("#exam-instructions") as HTMLTextAreaElement).value = values.instructions;
  ($("#exam-questions") as HTMLTextAreaElement).value = values.questions;
  ($("#exam-columns") as HTMLSelectElement).value = String(values.questionColumns ?? 1);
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
    questionColumns: values.questionColumns,
  });

  return { result, keyText, missing };
}

function prefillCorrection(keyText: string) {
  if (!keyText) return;
  const input = $("#key-input") as HTMLTextAreaElement;
  input.value = keyText;
  input.dispatchEvent(new Event("input"));
  saveAnswerKey(keyText);
  refreshRunState();
}

async function onGenerateExam() {
  if (!state.cv) {
    examStatus("Aguarde o OpenCV carregar.", "err");
    return;
  }
  const button = $("#exam-generate") as HTMLButtonElement;
  const box = $("#gabarito-box") as HTMLElement;
  const out = $("#gabarito-out") as HTMLTextAreaElement;

  button.disabled = true;
  box.classList.add("hidden");
  out.value = "";
  examStatus("Gerando PDF...");

  try {
    const values = readForm();
    const { result, keyText, missing } = await buildExamFromForm(values);
    downloadBlob(result.pdf, `${slugify(values.title || "prova")}.pdf`);
    saveStoredExam(values);
    state.override = false;

    if (missing.length > 0) {
      examStatus(
        `PDF gerado, mas o gabarito está incompleto: falta "! CORRETAS" nas questões ${missing.join(", ")}.`,
        "warn",
      );
      return;
    }

    out.value = keyText;
    box.classList.remove("hidden");
    prefillCorrection(keyText);
    examStatus(
      `PDF gerado: ${result.questionCount} questões, ${result.sheets} cartão(ões). Gabarito gerado abaixo.`,
      "ok",
    );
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
  const key = (document.querySelector("#key-input") as HTMLTextAreaElement | null)?.value ?? "";
  const hasImage = Boolean(state.pendingImages?.length);
  if (runButton) runButton.disabled = Boolean(state.busy) || !state.cv || !key.trim() || !hasImage;
}

/**
 * The reader builds its own template from the answer key (or question count),
 * so it never depends on the generator having run in this session.
 */
async function processorEngine(sheetNumber = 1): Promise<OmrEngine> {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");

  // Test hook path: a sample engine was injected via __runSample.
  if (state.override && state.engine) return state.engine;

  const keyText = ($("#key-input") as HTMLTextAreaElement).value.trim();
  if (!keyText) {
    throw new Error("Informe o gabarito para ler o cartão.");
  }
  const key = parseAnswerKey(keyText);
  const total = key.length;
  saveAnswerKey(keyText);

  const maxInput = $("#max-score") as HTMLInputElement;
  const parsedMax = parseFloat(maxInput.value);
  const maxScore = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : total;
  saveMaxScore(maxInput.value);

  const start = (Math.max(1, sheetNumber) - 1) * QUESTIONS_PER_SHEET;
  const chunk = Math.min(QUESTIONS_PER_SHEET, total - start);
  const sheetKey = key.slice(start, start + chunk);
  const sheetMax = (maxScore * chunk) / total;

  state.lastMaxScore = sheetMax;
  state.lastChunk = chunk;
  state.currentSheet = { index: sheetNumber, score: 0, max: sheetMax };

  const template = buildTemplateFromCounts(Array.from({ length: chunk }, () => 5));
  const marker = await createMarkerBlob();
  const evaluation = buildEvaluation(chunk, sheetKey, sheetMax);

  state.engine = await OmrEngine.create({
    cv,
    template: template as unknown as TemplateJson,
    evaluation: evaluation as any,
    resolveAsset: () => sourceToGrayMat(cv, marker),
  });
  return state.engine;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function renderEntry(entry: DisplayEntry) {
  const output = $("#output");
  const scoreEl = $("#score");
  const tableWrap = $("#explanation");
  const img = $("#result") as HTMLImageElement;

  if (entry.png) {
    img.src = entry.png;
    img.classList.remove("hidden");
  } else {
    img.removeAttribute("src");
    img.classList.add("hidden");
  }

  scoreEl.textContent =
    entry.score !== undefined
      ? `Nota: ${round2(entry.score)}${entry.max ? ` / ${round2(entry.max)}` : ""}`
      : "";
  scoreEl.classList.toggle("hidden", entry.score === undefined);

  const totalEl = $("#total-score");
  if (state.sheetScores && state.sheetScores.size > 1) {
    let sum = 0;
    let max = 0;
    for (const sheet of state.sheetScores.values()) {
      sum += sheet.score;
      max += sheet.max;
    }
    totalEl.textContent = `Total das folhas processadas: ${round2(sum)} / ${round2(max)}`;
    totalEl.classList.remove("hidden");
  } else {
    totalEl.classList.add("hidden");
  }

  const globalKey = (key: string) => {
    const match = /^q(\d+)$/.exec(key);
    return match ? `q${entry.start + parseInt(match[1], 10)}` : key;
  };
  const remapped: Record<string, string> = {};
  for (const [key, value] of Object.entries(entry.concatenated)) {
    remapped[globalKey(key)] = value;
  }

  output.textContent = JSON.stringify(
    {
      concatenated: remapped,
      response: entry.response,
      multiMarked: entry.multiMarked,
      score: entry.score,
      error: entry.error,
    },
    null,
    2,
  );

  tableWrap.innerHTML = "";
  if (entry.explanation && entry.explanation.length > 0) {
    const table = document.createElement("table");
    const hasSection = entry.explanation.some((row) => row.length > 6);
    const header = ["Q", "Marcado", "Gabarito", "Veredito", "Delta", "Score"];
    if (hasSection) header.push("Seção");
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
    for (const row of entry.explanation) {
      const trb = document.createElement("tr");
      row.forEach((cell, column) => {
        const td = document.createElement("td");
        td.textContent = column === 0 ? globalKey(cell) : cell;
        trb.appendChild(td);
      });
      tbody.appendChild(trb);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  const history = state.history ?? [];
  const nav = $("#result-nav");
  if (history.length > 1) {
    const index = state.historyIndex ?? 0;
    $("#result-position").textContent = `${index + 1} / ${history.length} · folha ${entry.sheet}`;
    ($("#result-prev") as HTMLButtonElement).disabled = index <= 0;
    ($("#result-next") as HTMLButtonElement).disabled = index >= history.length - 1;
    nav.classList.remove("hidden");
  } else {
    nav.classList.add("hidden");
  }
}

function showHistory(index: number) {
  const history = state.history ?? [];
  if (index < 0 || index >= history.length) return;
  state.historyIndex = index;
  renderEntry(history[index]);
}

function pushHistory(entry: DisplayEntry) {
  if (!state.history) state.history = [];
  state.history.push(entry);
  state.historyIndex = state.history.length - 1;
  renderEntry(entry);
}

interface SheetRead {
  sheet: number;
  start: number;
  chunk: number;
  max: number;
  result: ProcessResult;
  png: string | null;
  debug: unknown;
}

async function readForSheet(file: File, sheetNumber: number): Promise<SheetRead> {
  const cv = state.cv!;
  const mat = await sourceToGrayMat(cv, file, 2400);
  try {
    const engine = await processorEngine(sheetNumber);
    const result = engine.processMat(mat, file.name);
    const png =
      result.finalMarked && !result.finalMarked.empty()
        ? matToDataUrl((engine as any).cv, result.finalMarked)
        : null;
    result.finalMarked?.delete();
    return {
      sheet: sheetNumber,
      start: (sheetNumber - 1) * QUESTIONS_PER_SHEET,
      chunk: state.lastChunk ?? 0,
      max: state.lastMaxScore ?? 0,
      result,
      png,
      debug: (engine as any).imageInstanceOps.lastDebug,
    };
  } finally {
    mat.delete();
  }
}

function commitRead(read: SheetRead, started: number): void {
  if (!state.sheetScores) state.sheetScores = new Map();
  if (read.result.score !== undefined) {
    state.sheetScores.set(read.sheet, { score: read.result.score, max: read.max });
  }

  (window as any).__result = read.result.concatenated;
  (window as any).__score = read.result.score;
  (window as any).__debug = read.debug;
  (window as any).__png = read.png;

  pushHistory({
    sheet: read.sheet,
    start: read.start,
    png: read.png,
    score: read.result.score,
    max: read.max,
    concatenated: read.result.concatenated,
    response: read.result.response,
    multiMarked: read.result.multiMarked,
    error: read.result.error,
    explanation: read.result.explanation,
  });

  if (read.result.error) {
    status(read.result.error, "err");
    return;
  }
  console.log("RESULT", JSON.stringify(read.result.concatenated));
  status(`Processado em ${Math.round(performance.now() - started)} ms`, "ok");
}

function nextUnprocessedSheet(pages: number): number {
  const done = new Set(state.sheetScores?.keys() ?? []);
  for (let sheet = 1; sheet <= pages; sheet += 1) {
    if (!done.has(sheet)) return sheet;
  }
  return pages;
}

function chunkSizeFor(sheet: number, total: number): number {
  return Math.min(QUESTIONS_PER_SHEET, total - (sheet - 1) * QUESTIONS_PER_SHEET);
}

/**
 * Without a selector, a sheet sent alone must be identified by its content:
 * read it once per distinct layout and compare the answers with every key
 * slice of that size.
 */
async function identifySheet(file: File, key: string[], pages: number): Promise<SheetRead | null> {
  const bySize = new Map<number, number[]>();
  for (let sheet = 1; sheet <= pages; sheet += 1) {
    const size = chunkSizeFor(sheet, key.length);
    const list = bySize.get(size) ?? [];
    list.push(sheet);
    bySize.set(size, list);
  }

  let best: { read: SheetRead; matches: number; size: number; sheet: number } | null = null;
  for (const [size, sheets] of bySize) {
    const read = await readForSheet(file, sheets[0]);
    for (const sheet of sheets) {
      const start = (sheet - 1) * QUESTIONS_PER_SHEET;
      let matches = 0;
      for (let i = 0; i < size; i += 1) {
        if (read.result.concatenated[`q${i + 1}`] === key[start + i]) matches += 1;
      }
      if (!best || matches > best.matches) {
        best = { read, matches, size, sheet };
      }
    }
  }

  if (!best || best.matches / best.size < 0.6) return null;
  if (best.sheet === best.read.sheet) return best.read;
  // The identification read was scored against another sheet's key slice,
  // so read it again with the sheet that actually matches.
  return readForSheet(file, best.sheet);
}

async function processPending() {
  const files = state.pendingImages ?? [];
  if (files.length === 0) {
    status("Escolha a foto do cartão primeiro.", "err");
    return;
  }
  const runBtn = $("#run") as HTMLButtonElement;
  state.busy = true;
  runBtn.disabled = true;
  const started = performance.now();

  try {
    let key: string[] = [];
    try {
      key = parseAnswerKey(($("#key-input") as HTMLTextAreaElement).value);
    } catch {
      /* invalid key is reported by the engine */
    }
    const pages = Math.max(1, Math.ceil(key.length / QUESTIONS_PER_SHEET));
    const batch = files.length > 1 && pages > 1;

    if (batch) {
      state.sheetScores = new Map();
      state.history = [];
      state.historyIndex = undefined;
    }

    const limit = batch ? Math.min(files.length, pages) : files.length;
    for (let i = 0; i < limit; i += 1) {
      if (limit > 1) status(`Processando ${i + 1} de ${limit}...`);

      // Identify by content first: the file picker does not guarantee sheet order.
      let read = key.length > 0 && pages > 1 ? await identifySheet(files[i], key, pages) : null;
      if (!read) {
        const sheet = batch ? i + 1 : pages > 1 ? nextUnprocessedSheet(pages) : 1;
        read = await readForSheet(files[i], sheet);
      }
      commitRead(read, started);
    }

    if (limit > 1) {
      status(`Lote concluído: ${limit} folha(s). Veja o total abaixo.`, "ok");
    }
  } catch (error) {
    status((error as Error).message, "err");
    console.error(error);
  } finally {
    state.busy = false;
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
          <label class="field">Colunas das questões
            <select id="exam-columns">
              <option value="1" selected>1 coluna (largura total)</option>
              <option value="2">2 colunas (meia largura)</option>
            </select>
          </label>
          <div class="row">
            <button id="exam-sample" class="ghost">Preencher questões de exemplo</button>
          </div>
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
              <label class="field">Gabarito
                <textarea id="key-input" rows="6" spellcheck="false" placeholder="A,B,C,D,E,ACE,..."></textarea>
              </label>
              <p class="hint">O gabarito define quantas questões e quais são as respostas corretas.</p>
              <label class="field">Nota máxima <input id="max-score" type="number" min="0" step="0.1" placeholder="10"></label>
              <p class="hint">Em branco = 1 ponto por questão (nota máxima = nº de questões).</p>
              <div class="row actions">
                <button id="file-open" class="ghost">Arquivo</button>
                <button id="camera-open" class="ghost">Câmera</button>
                <button id="run" disabled>Processar</button>
              </div>
              <input type="file" id="f-image" accept="image/*" multiple class="hidden">
              <input type="file" id="f-camera" accept="image/*" capture="environment" class="hidden">
              <div class="status" id="status">Carregando OpenCV.js (~10 MB)...</div>
            </section>

          </div>

          <div>
            <section class="panel">
              <h2>Resultado</h2>
              <div class="result-nav hidden" id="result-nav">
                <button id="result-prev" class="ghost" title="Anterior">‹</button>
                <span id="result-position"></span>
                <button id="result-next" class="ghost" title="Próximo">›</button>
              </div>
              <div class="score hidden" id="score"></div>
              <div class="score-total hidden" id="total-score"></div>
              <div id="explanation"></div>
              <img id="result" class="hidden" alt="Cartão processado" />
              <pre id="output">—</pre>
            </section>
          </div>
        </div>
      </section>

      <div id="camera-modal" class="modal hidden">
        <div class="modal-card">
          <video id="camera-video" autoplay playsinline muted></video>
          <div class="row">
            <button id="camera-shot">Tirar foto</button>
            <button id="camera-close" class="ghost">Cancelar</button>
          </div>
          <div class="status" id="camera-status"></div>
        </div>
      </div>
    </main>
  `;

  ($("#exam-questions") as HTMLTextAreaElement).value = EXAMPLE_QUESTIONS;

  document.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
    button.onclick = () => showTab(button.dataset.tab as "generate" | "correct");
  });

  ($("#exam-generate") as HTMLButtonElement).onclick = () => void onGenerateExam();

  ($("#exam-sample") as HTMLButtonElement).onclick = () => {
    ($("#exam-questions") as HTMLTextAreaElement).value = EXAMPLE_QUESTIONS;
    examStatus("Questões de exemplo preenchidas.", "ok");
  };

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

  const keyInput = $("#key-input") as HTMLTextAreaElement;
  keyInput.oninput = () => {
    state.override = false;
    try {
      const count = parseAnswerKey(keyInput.value).length;
      ($("#max-score") as HTMLInputElement).placeholder = String(count);
    } catch {
      /* keep previous placeholder */
    }
    refreshRunState();
  };

  const setImages = (files: File[]) => {
    if (files.length === 0) return;
    state.pendingImages = files;
    status(
      files.length === 1
        ? `Arquivo selecionado: ${files[0].name}`
        : `${files.length} arquivos selecionados`,
      "ok",
    );
    refreshRunState();
  };
  ($("#file-open") as HTMLButtonElement).onclick = () =>
    ($("#f-image") as HTMLInputElement).click();

  ($("#f-image") as HTMLInputElement).onchange = (e) => {
    const files = Array.from((e.target as HTMLInputElement).files ?? []);
    setImages(files);
  };
  ($("#f-camera") as HTMLInputElement).onchange = (e) =>
    setImages(Array.from((e.target as HTMLInputElement).files ?? []));

  let cameraStream: MediaStream | null = null;
  const video = $("#camera-video") as HTMLVideoElement;
  const modal = $("#camera-modal") as HTMLElement;
  const cameraStatus = $("#camera-status") as HTMLElement;

  const closeCamera = () => {
    modal.classList.add("hidden");
    video.srcObject = null;
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  };

  ($("#camera-open") as HTMLButtonElement).onclick = async () => {
    cameraStatus.textContent = "";
    modal.classList.remove("hidden");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Câmera não suportada");
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      video.srcObject = cameraStream;
    } catch (error) {
      console.warn("[camera]", error);
      closeCamera();
      // Fallback: native camera/file picker (works over plain http on phones).
      ($("#f-camera") as HTMLInputElement).click();
    }
  };

  ($("#camera-close") as HTMLButtonElement).onclick = () => closeCamera();

  ($("#camera-shot") as HTMLButtonElement).onclick = async () => {
    if (!video.videoWidth || !video.videoHeight) {
      cameraStatus.textContent = "A câmera ainda não está pronta.";
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!blob) {
      cameraStatus.textContent = "Não foi possível capturar a foto.";
      return;
    }
    setImages([new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" })]);
    closeCamera();
    status("Foto capturada. Clique em Processar.", "ok");
  };

  ($("#run") as HTMLButtonElement).onclick = () => void processPending();
  ($("#result-prev") as HTMLButtonElement).onclick = () =>
    showHistory((state.historyIndex ?? 0) - 1);
  ($("#result-next") as HTMLButtonElement).onclick = () =>
    showHistory((state.historyIndex ?? 0) + 1);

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
      questions: values.questions ?? EXAMPLE_QUESTIONS,
      students: values.students ?? "",
      answerKey: values.answerKey ?? "",
      blankSheets: values.blankSheets ?? 1,
      questionColumns: values.questionColumns ?? 1,
    };
    const { result, keyText, missing } = await buildExamFromForm(merged);
    if (missing.length === 0) prefillCorrection(keyText);
    state.override = false;
    const pages = splitIntoSheets(result.questionCount);
    const layout = computeSheetLayout(pages[0].count);
    const layouts = pages.map((page) => {
      const pageLayout = computeSheetLayout(page.count);
      return {
        start: page.start,
        count: page.count,
        columns: pageLayout.columns,
        rowsPerColumn: pageLayout.rowsPerColumn,
        columnWidth: pageLayout.columnWidth,
        positions: pageLayout.positions,
      };
    });
    return {
      pdfBase64: await blobToBase64(result.pdf),
      markerBase64: await blobToBase64(result.marker),
      template: result.template,
      evaluation: result.evaluation,
      questionCount: result.questionCount,
      sheets: pages.length,
      totalSheets: result.sheets,
      layouts,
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
    status("");

    const stored = loadStoredExam();
    if (stored) {
      fillForm(stored);
      examStatus("Última prova restaurada no formulário.", "ok");
    }

    const key = loadAnswerKey();
    if (key) ($("#key-input") as HTMLTextAreaElement).value = key;
    const maxScore = loadMaxScore();
    if (maxScore) ($("#max-score") as HTMLInputElement).value = maxScore;
    ($("#key-input") as HTMLTextAreaElement).dispatchEvent(new Event("input"));
    refreshRunState();
  } catch (error) {
    status(`Falha ao carregar OpenCV.js: ${(error as Error).message}`, "err");
    console.error(error);
  }
}

void main();

export type { Mat };
