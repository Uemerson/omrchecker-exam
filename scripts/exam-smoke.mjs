/**
 * End-to-end test of the exam generator:
 *  1. generates a PDF (questions + answer sheet) in the browser
 *  2. rasterises the answer-sheet page with pdftoppm
 *  3. feeds it back through the OMR engine using the generated template
 *  4. compares the read answers with the answer key
 *
 * Usage: npm run test:exam
 */
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Jimp } from "jimp";
import { chromium } from "playwright";

const PORT = 4186;
const server = spawn("python3", ["-m", "http.server", String(PORT), "--directory", "dist"], {
  stdio: "ignore",
});
const cleanup = () => {
  try {
    server.kill("SIGTERM");
  } catch {
    /* ignore */
  }
};
process.on("exit", cleanup);

const questions = `# Prova gerada pelo teste
? Q1 (5 alternativas) capital do Brasil?
A) Rio de Janeiro
B) São Paulo
C) Brasília
D) Salvador
E) Recife
? Q2 (4 alternativas) 7 x 8?
A) 54
B) 56
C) 48
D) 64
? Q3 (3 alternativas) planeta vermelho?
A) Vênus
B) Júpiter
C) Marte
? Q4 (5 alternativas) maior oceano?
A) Atlântico
B) Índico
C) Ártico
D) Pacífico
E) Antártico
? Q5 (5 alternativas) elemento químico do sal?
A) Ouro
B) Prata
C) Ferro
D) Sódio
E) Cloro
? Q6 (4 alternativas) H2O é?
A) Sal
B) Água
C) Açúcar
D) Álcool
? Q7 (5 alternativas) 10 + 5?
A) 12
B) 13
C) 14
D) 15
E) 16
? Q8 (3 alternativas) cor do céu?
A) Verde
B) Azul
C) Vermelho
? Q9 (5 alternativas) dias da semana?
A) 5
B) 6
C) 7
D) 8
E) 9
? Q10 (4 alternativas) idioma do Brasil?
A) Inglês
B) Espanhol
C) Português
D) Francês`;

const answerKey = ["A", "B", "C", "D", "E", "B", "D", "B", "C", "C"];

await sleep(1500);

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

const failures = [];
try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });

  const generated = await page.evaluate(
    async ({ questions, answerKey }) => window.__generateExam({
      title: "Prova do teste",
      questions,
      answerKey: answerKey.join(","),
      students: "Aluno de Teste",
    }),
    { questions, answerKey },
  );

  await page.locator('[data-tab="correct"]').click();

  const dir = mkdtempSync(join(tmpdir(), "omr-exam-"));
  const pdfPath = join(dir, "exam.pdf");
  writeFileSync(pdfPath, Buffer.from(generated.pdfBase64, "base64"));
  const info = execFileSync("pdfinfo", [pdfPath]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);
  console.log(`PDF: ${pages} página(s), ${generated.questionCount} questões, template com ${Object.keys(generated.template.fieldBlocks).length} blocos`);

  const optionCounts = Object.values(generated.template.fieldBlocks).map(
    (block) => block.bubbleValues.length,
  );
  console.log("bolhas por questão:", JSON.stringify(optionCounts));
  optionCounts.forEach((count, i) => {
    if (count !== 5) failures.push(`q${i + 1}: template com ${count} bolhas, esperado 5 (layout fixo)`);
  });

  // Answer sheet is the last page.
  execFileSync("pdftoppm", ["-png", "-r", "200", "-f", String(pages), "-l", String(pages), pdfPath, join(dir, "sheet")]);
  // Question page for visual inspection.
  execFileSync("pdftoppm", ["-png", "-r", "110", "-f", "1", "-l", "1", pdfPath, join(dir, "questions")]);

  const sheetPng = readdirSync(dir).find((f) => f.startsWith("sheet") && f.endsWith(".png"));
  if (!sheetPng) throw new Error("pdftoppm produced no sheet image");
  const sheetPath = join(dir, sheetPng);
  console.log("cartão rasterizado:", sheetPath);

  // Simulate a student filling the bubbles, using the same geometry constants.
  const filledPath = join(dir, "filled.png");
  {
    const image = await Jimp.read(sheetPath);
    const { data, width, height } = image.bitmap;
    const scale = width / 595; // PAGE.width
    const PAGE_INSET = 42;
    const fillDisk = (cx, cy, r) => {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (dx * dx + dy * dy > r * r) continue;
          const px = Math.round(cx + dx);
          const py = Math.round(cy + dy);
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          const idx = (py * width + px) * 4;
          data[idx] = 0; data[idx + 1] = 0; data[idx + 2] = 0; data[idx + 3] = 255;
        }
      }
    };

    const BUBBLE = 10, GAP = 3.5;
    answerKey.forEach((letter, i) => {
      const optionIndex = "ABCDEFGH".indexOf(letter);
      const position = generated.layout.positions[i];
      const pageX = PAGE_INSET + position.x + optionIndex * (BUBBLE + GAP) + BUBBLE / 2;
      const pageY = PAGE_INSET + position.y + BUBBLE / 2;
      fillDisk(pageX * scale, pageY * scale, (BUBBLE / 2 - 0.8) * scale);
    });

    await image.write(filledPath);
  }
  console.log("cartão preenchido:", filledPath);

  await page.evaluate(() => { window.__result = undefined; });
  await page.setInputFiles("#f-image", filledPath);
  await sleep(500);
  await page.locator("#run").click();
  try {
    await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 120000 });
  } catch (error) {
    console.log("status:", await page.textContent("#status"));
    console.log("label:", await page.textContent("#current-exam"));
    console.log("key:", await page.inputValue("#key-input"));
    console.log("run disabled:", await page.locator("#run").isDisabled());
    throw error;
  }
  await sleep(300);

  const read = await page.evaluate(() => ({
    result: window.__result,
    score: window.__score,
    status: document.querySelector("#status")?.textContent,
  }));
  console.log("leitura:", read.status);
  console.log(JSON.stringify(read.result));

  answerKey.forEach((letter, i) => {
    const got = read.result?.[`q${i + 1}`];
    if (got !== letter) failures.push(`q${i + 1}: esperado '${letter}', lido '${got}'`);
  });
  if (read.score !== 10) failures.push(`nota: esperado 10, obtido ${read.score}`);

  // 120 questions must use the 3-column layout and still produce a valid template.
  const big = await page.evaluate(async () => {
    const questions = Array.from(
      { length: 120 },
      (_, i) => `? Questão ${i + 1}\nA) a\nB) b\nC) c\nD) d\nE) e`,
    ).join("\n");
    const result = await window.__generateExam({
      title: "Prova grande",
      questions,
      students: "Ana\nBruno",
    });
    return {
      blocks: Object.keys(result.template.fieldBlocks).length,
      sheets: result.sheets,
      totalSheets: result.totalSheets,
      columns: result.layout.columns,
    };
  });
  // Incomplete "! CORRETAS" must still produce a visible key with "?".
  const partial = await page.evaluate(async () =>
    window.__generateExam({
      title: "Parcial",
      questions: "? Q1\nA) a\nB) b\nC) c\n! CORRETAS: A\n? Q2\nA) a\nB) b\n! CORRETAS: B\n? Q3\nA) a\nB) b",
    }),
  );
  console.log("gabarito parcial:", partial.keyText, "faltando:", JSON.stringify(partial.missing));
  if (partial.keyText !== "A,B,?") failures.push(`gabarito parcial: esperado 'A,B,?', veio '${partial.keyText}'`);
  if (JSON.stringify(partial.missing) !== "[3]") failures.push(`questões faltando: esperado [3], veio ${JSON.stringify(partial.missing)}`);

  console.log("120 questões:", JSON.stringify(big));
  if (big.columns !== 3) failures.push(`120 questões deveriam usar 3 colunas, usou ${big.columns}`);
  // One block per question keeps each row's option count independent.
  if (big.blocks !== 120) failures.push(`120 questões deveriam gerar 120 blocos, gerou ${big.blocks}`);

  if (big.totalSheets !== 2) failures.push(`2 alunos deveriam gerar 2 cartões, gerou ${big.totalSheets}`);
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nExam generator + reader: all assertions passed.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
