import "./styles.css";
import { loadOpenCV } from "./opencv";
import { OmrEngine } from "./engine";
import { sourceToGrayMat, matToCanvas, matToDataUrl } from "./adapters/browser-image";
import { computeSheetLayout, generateExam, parseAnswerKey, parseExamText } from "./exam";
import type { GeneratedExam } from "./exam";
import type { Cv, EvaluationJson, Mat, ProcessResult, TemplateJson } from "./types";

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

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Missing element: ${sel}`);
  return el as T;
};

interface State {
  cv?: Cv;
  engine?: OmrEngine;
  sampleBase?: string;
  customMarker?: File;
  customTemplate?: TemplateJson;
  customConfig?: Record<string, unknown>;
  customEvaluation?: EvaluationJson;
  pendingImage?: Blob | string;
  pendingName?: string;
  generated?: GeneratedExam;
}

const state: State = {};

function status(message: string, kind: "ok" | "err" | "warn" | "" = "") {
  const el = $("#status");
  el.textContent = message;
  el.className = `status ${kind}`;
}

async function fetchJson<T>(url: string): Promise<T | undefined> {
  const res = await fetch(url);
  if (!res.ok) return undefined;
  return (await res.json()) as T;
}

async function buildSampleEngine(sampleId: string): Promise<void> {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");
  const base = `samples/${sampleId}`;
  const template = await fetchJson<TemplateJson>(`${base}/template.json`);
  if (!template) throw new Error(`template.json não encontrado em ${base}`);

  const config = await fetchJson<Record<string, unknown>>(`${base}/config.json`);
  const evaluation = await fetchJson<EvaluationJson>(`${base}/evaluation.json`);

  state.sampleBase = base;
  state.engine = await OmrEngine.create({
    cv,
    template,
    config: config as any,
    evaluation,
    relativeDir: base,
    resolveAsset: (path) => sourceToGrayMat(cv, `${base}/${path}`),
  });
}

async function buildCustomEngine(): Promise<void> {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");
  if (!state.customTemplate) throw new Error("Selecione um template.json");

  state.engine = await OmrEngine.create({
    cv,
    template: state.customTemplate,
    config: state.customConfig as any,
    evaluation: state.customEvaluation,
    resolveAsset: async () => {
      if (!state.customMarker) throw new Error("O template usa marcador: selecione a imagem do marcador");
      return sourceToGrayMat(cv, state.customMarker);
    },
  });
  state.sampleBase = undefined;
}

// --- Exam generation -------------------------------------------------------

function examStatus(message: string, kind: "ok" | "err" | "warn" | "" = "") {
  const el = document.querySelector("#exam-status");
  if (!el) return;
  el.textContent = message;
  el.className = `status ${kind}`;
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

interface ExamFormValues {
  title: string;
  instructions: string;
  questions: string;
  students: string;
  answerKey: string;
  blankSheets: number;
}

async function buildExamFromForm(values: ExamFormValues): Promise<GeneratedExam> {
  const parsed = parseExamText(values.questions);
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors.slice(0, 3).join(" "));
  }
  const title = (values.title || parsed.title || "Prova").trim();
  const students = values.students
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const keyText = values.answerKey.trim();
  const answerKey = keyText ? parseAnswerKey(keyText, parsed.questions.length) : undefined;

  return generateExam({
    title,
    instructions: values.instructions.trim() || undefined,
    questions: parsed.questions,
    students,
    blankSheets: values.blankSheets,
    answerKey,
  });
}

async function useGeneratedExam(result: GeneratedExam) {
  const cv = state.cv;
  if (!cv) throw new Error("OpenCV ainda não carregado");
  state.generated = result;
  state.customTemplate = result.template as TemplateJson;
  state.customEvaluation = result.evaluation as EvaluationJson | undefined;
  state.customMarker = new File([result.marker], "marker.png", { type: "image/png" });
  await buildCustomEngine();
  status("Template da prova gerada carregado no corretor. Envie a foto do cartão.", "ok");
}

async function onGenerateExam() {
  const values: ExamFormValues = {
    title: ($("#exam-title") as HTMLInputElement).value,
    instructions: ($("#exam-instructions") as HTMLTextAreaElement).value,
    questions: ($("#exam-questions") as HTMLTextAreaElement).value,
    students: ($("#exam-students") as HTMLTextAreaElement).value,
    answerKey: ($("#exam-key") as HTMLInputElement).value,
    blankSheets: parseInt(($("#exam-sheets") as HTMLInputElement).value || "1", 10),
  };

  if (!state.cv) {
    examStatus("Aguarde o OpenCV carregar.", "err");
    return;
  }

  const button = $("#exam-generate") as HTMLButtonElement;
  button.disabled = true;
  examStatus("Gerando PDF...");
  try {
    const result = await buildExamFromForm(values);
    await useGeneratedExam(result);
    const name = slugify(values.title || "prova");
    downloadBlob(result.pdf, `${name}.pdf`);
    const useButton = $("#exam-use") as HTMLButtonElement;
    useButton.disabled = false;
    (window as any).__examResult = {
      template: result.template,
      evaluation: result.evaluation,
      questionCount: result.questionCount,
      sheets: result.sheets,
    };
    examStatus(
      `PDF gerado: ${result.questionCount} questões, ${result.sheets} cartão(ões). Template já carregado no corretor.`,
      "ok",
    );
  } catch (error) {
    examStatus((error as Error).message, "err");
    console.error(error);
  } finally {
    button.disabled = false;
  }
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
  const engine = state.engine;
  if (!engine) {
    status("Escolha um sample ou carregue um template antes.", "err");
    return;
  }
  if (!state.pendingImage) {
    status("Escolha uma imagem da folha primeiro.", "err");
    return;
  }
  const runBtn = $("#run") as HTMLButtonElement;
  runBtn.disabled = true;
  status("Processando...");
  const started = performance.now();
  try {
    const result = await engine.processImage(
      state.pendingImage,
      state.pendingName ?? "omr",
      2400,
    );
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
    runBtn.disabled = false;
  }
}

function buildUi() {
  const app = $("#app");
  app.innerHTML = `
    <header>
      <h1>OMRChecker JS</h1>
      <p>Port fiel (TypeScript + OpenCV.js) do OMRChecker — roda 100% no navegador.</p>
    </header>
    <main>
      <div>
        <section class="panel">
          <h2>Criar prova</h2>
          <label class="field">Título <input id="exam-title" placeholder="Prova de História — 1º bimestre"></label>
          <label class="field">Instruções (opcional) <textarea id="exam-instructions" rows="2" placeholder="Leia com atenção..."></textarea></label>
          <label class="field">Questões <textarea id="exam-questions" rows="9" spellcheck="false"></textarea></label>
          <p class="hint">Formato: <code># título</code> · <code>? enunciado</code> · <code>A) alternativa</code> (até E).</p>
          <label class="field">Alunos (um por linha, opcional) <textarea id="exam-students" rows="2" placeholder="Ana Silva&#10;Bruno Souza"></textarea></label>
          <label class="field">Gabarito (opcional) <input id="exam-key" placeholder="A,B,C,D,E..."></label>
          <label class="field">Cartões em branco <input id="exam-sheets" type="number" min="1" max="60" value="1"></label>
          <div class="row">
            <button id="exam-generate">Gerar PDF</button>
            <button id="exam-use" class="ghost" disabled>Usar no corretor</button>
          </div>
          <div class="status" id="exam-status"></div>
        </section>

        <section class="panel">
          <h2>Samples</h2>
          <div class="row" id="samples"></div>
          <div class="status" id="status">Carregando OpenCV.js (~10 MB)...</div>
        </section>

        <section class="panel">
          <h2>Template próprio</h2>
          <label class="file">template.json <input type="file" id="f-template" accept=".json,application/json"></label>
          <label class="file">config.json <input type="file" id="f-config" accept=".json,application/json"></label>
          <label class="file">evaluation.json <input type="file" id="f-evaluation" accept=".json,application/json"></label>
          <label class="file">marcador (jpg) <input type="file" id="f-marker" accept="image/*"></label>
        </section>

        <section class="panel">
          <h2>Folha do aluno</h2>
          <label class="file">arquivo <input type="file" id="f-image" accept="image/*"></label>
          <label class="file">câmera <input type="file" id="f-camera" accept="image/*" capture="environment"></label>
          <div class="row">
            <button id="run">Processar</button>
          </div>
        </section>
      </div>

      <div>
        <section class="panel">
          <h2>Resultado</h2>
          <div class="score hidden" id="score"></div>
          <div id="explanation"></div>
          <canvas id="result"></canvas>
          <pre id="output">—</pre>
        </section>
      </div>
    </main>
  `;

  const defaultQuestions = `# Prova de exemplo
? Qual é a capital do Brasil?
A) Rio de Janeiro
B) São Paulo
C) Brasília
D) Salvador
E) Recife
? Quanto é 7 x 8?
A) 54
B) 56
C) 48
D) 64
E) 42
? Qual planeta é conhecido como planeta vermelho?
A) Vênus
B) Júpiter
C) Marte
D) Mercúrio
E) Saturno`;
  ($("#exam-questions") as HTMLTextAreaElement).value = defaultQuestions;

  ($("#exam-generate") as HTMLButtonElement).onclick = () => void onGenerateExam();
  ($("#exam-use") as HTMLButtonElement).onclick = async () => {
    if (!state.generated) return;
    try {
      await useGeneratedExam(state.generated);
    } catch (error) {
      examStatus((error as Error).message, "err");
    }
  };

  // Test hook: same pipeline as the button, without the download.
  (window as any).__generateExam = async (values: Partial<ExamFormValues> = {}) => {
    const merged: ExamFormValues = {
      title: values.title ?? "Prova",
      instructions: values.instructions ?? "",
      questions: values.questions ?? defaultQuestions,
      students: values.students ?? "",
      answerKey: values.answerKey ?? "",
      blankSheets: values.blankSheets ?? 1,
    };
    const result = await buildExamFromForm(merged);
    await useGeneratedExam(result);
    const layout = computeSheetLayout(result.questionCount);
    return {
      pdfBase64: await blobToBase64(result.pdf),
      markerBase64: await blobToBase64(result.marker),
      template: result.template,
      evaluation: result.evaluation,
      questionCount: result.questionCount,
      sheets: result.sheets,
      layout: {
        columns: layout.columns,
        rowsPerColumn: layout.rowsPerColumn,
        columnWidth: layout.columnWidth,
        positions: layout.positions,
      },
    };
  };

  const samplesEl = $("#samples");
  for (const sample of SAMPLES) {
    const btn = document.createElement("button");
    btn.className = "ghost";
    btn.textContent = sample.label;
    btn.onclick = async () => {
      try {
        status(`Carregando ${sample.label}...`);
        await buildSampleEngine(sample.id);
        Array.from(samplesEl.children).forEach((c) => c.classList.remove("active"));
        btn.classList.add("active");
        state.pendingImage = sample.image;
        state.pendingName = sample.image.split("/").pop();
        status("Template carregado. Clique em Processar.", "ok");
        await processPending();
      } catch (error) {
        status((error as Error).message, "err");
        console.error(error);
      }
    };
    samplesEl.appendChild(btn);
  }

  const refreshCustomEngine = async () => {
    if (!state.cv || !state.customTemplate) return;
    try {
      await buildCustomEngine();
      status("Template próprio carregado. Envie a imagem da folha.", "ok");
    } catch (error) {
      status((error as Error).message, "warn");
    }
  };

  const readJson = async <T>(input: HTMLInputElement): Promise<T | undefined> => {
    const file = input.files?.[0];
    if (!file) return undefined;
    return JSON.parse(await file.text()) as T;
  };

  ($("#f-template") as HTMLInputElement).onchange = async (e) => {
    state.customTemplate = await readJson<TemplateJson>(e.target as HTMLInputElement);
    await refreshCustomEngine();
  };
  ($("#f-config") as HTMLInputElement).onchange = async (e) => {
    state.customConfig = await readJson<Record<string, unknown>>(e.target as HTMLInputElement);
    await refreshCustomEngine();
  };
  ($("#f-evaluation") as HTMLInputElement).onchange = async (e) => {
    state.customEvaluation = await readJson<EvaluationJson>(e.target as HTMLInputElement);
    await refreshCustomEngine();
  };
  ($("#f-marker") as HTMLInputElement).onchange = async (e) => {
    state.customMarker = (e.target as HTMLInputElement).files?.[0];
    await refreshCustomEngine();
  };

  const setImage = async (file: File | undefined) => {
    if (!file) return;
    state.pendingImage = file;
    state.pendingName = file.name;
    if (state.customTemplate) {
      try {
        await buildCustomEngine();
      } catch (error) {
        status((error as Error).message, "err");
        return;
      }
    }
  };
  ($("#f-image") as HTMLInputElement).onchange = (e) =>
    setImage((e.target as HTMLInputElement).files?.[0]);
  ($("#f-camera") as HTMLInputElement).onchange = (e) =>
    setImage((e.target as HTMLInputElement).files?.[0]);

  ($("#run") as HTMLButtonElement).onclick = () => void processPending();
}

async function main() {
  buildUi();
  try {
    state.cv = await loadOpenCV();
    (window as any).__cvReady = true;
    console.log("CV READY");
    status("OpenCV pronto. Escolha um sample ou carregue seu template.", "ok");
    ($("#run") as HTMLButtonElement).disabled = false;
  } catch (error) {
    status(`Falha ao carregar OpenCV.js: ${(error as Error).message}`, "err");
    console.error(error);
  }
}

void main();

export type { Mat };
