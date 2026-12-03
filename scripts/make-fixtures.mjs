/**
 * Builds the fixtures inside ./teste:
 *   - prova.pdf               exam (questions + blank answer sheet)
 *   - cartao-completo.png      answer sheet with all correct answers
 *   - cartao-uma-correta.png   only question 1 answered (correct)
 *
 * Reads the question text from teste/exemplo.txt and the key from
 * teste/gabarito.txt, generates the PDF in the browser, rasterises the answer
 * sheet with pdftoppm, fills the bubbles and (as a check) runs both sheets
 * back through the OMR engine.
 *
 * Usage: npm run fixtures
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { Jimp } from "jimp";

const PORT = 4187;
const OUT_DIR = join(process.cwd(), "teste", "exemplo");
const PAGE_WIDTH = 595;
const PAGE_INSET = 42;
const BUBBLE = 10;
const GAP = 3.5;

const questionsText = readFileSync(join(OUT_DIR, "exemplo.txt"), "utf8");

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

await sleep(1500);

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

async function fillSheet(layout, basePath, outPath, marked) {
  {
    const image = await Jimp.read(basePath);
    const { data, width, height } = image.bitmap;
    const scale = width / PAGE_WIDTH;

    const fillDisk = (cx, cy, r) => {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (dx * dx + dy * dy > r * r) continue;
          const px = Math.round(cx + dx);
          const py = Math.round(cy + dy);
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          const idx = (py * width + px) * 4;
          data[idx] = 15;
          data[idx + 1] = 15;
          data[idx + 2] = 15;
          data[idx + 3] = 255;
        }
      }
    };

    marked.forEach((token, index) => {
      if (!token) return;
      const position = layout.positions[index];
      for (const letter of token) {
        const optionIndex = "ABCDEFGH".indexOf(letter);
        if (optionIndex < 0) continue;
        const pageX = PAGE_INSET + position.x + optionIndex * (BUBBLE + GAP) + BUBBLE / 2;
        const pageY = PAGE_INSET + position.y + BUBBLE / 2;
        fillDisk(pageX * scale, pageY * scale, (BUBBLE / 2 - 0.6) * scale);
      }
    });

    await image.write(outPath);
  }
}

async function readSheet(imagePath) {
  await page.evaluate(() => {
    window.__result = undefined;
    window.__score = undefined;
  });
  await page.setInputFiles("#f-image", imagePath);
  await sleep(400);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 120000 });
  await sleep(200);
  return page.evaluate(() => ({ result: window.__result, score: window.__score }));
}

const failures = [];
try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });
  await page.locator('[data-tab="correct"]').click();

  const generated = await page.evaluate(
    async (text) =>
      window.__generateExam({
        title: "Prova de exemplo — conhecimentos gerais",
        questions: text,
        students: "",
        blankSheets: 1,
      }),
    questionsText,
  );

  const answers = generated.evaluation?.options?.answers_in_order;
  if (!answers || !Array.isArray(answers)) {
    throw new Error("A prova não gerou gabarito — confira as linhas '! CORRETAS'.");
  }
  writeFileSync(join(OUT_DIR, "gabarito.txt"), answers.join(",") + "\n");
  const dir = mkdtempSync(join(tmpdir(), "omr-fixtures-"));
  const pdfPath = join(OUT_DIR, "prova.pdf");
  writeFileSync(pdfPath, Buffer.from(generated.pdfBase64, "base64"));

  const info = execFileSync("pdfinfo", [pdfPath]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);

  execFileSync("pdftoppm", ["-png", "-r", "200", "-f", String(pages), "-l", String(pages), pdfPath, join(dir, "sheet")]);
  const sheetName = readdirSync(dir).find((f) => f.startsWith("sheet") && f.endsWith(".png"));
  if (!sheetName) throw new Error("pdftoppm não gerou a imagem do cartão");
  const blankSheet = join(dir, sheetName);

  const completePath = join(OUT_DIR, "cartao-completo.png");
  const onePath = join(OUT_DIR, "cartao-uma-correta.png");

  await fillSheet(generated.layout, blankSheet, completePath, answers);
  await fillSheet(
    generated.layout,
    blankSheet,
    onePath,
    answers.map((answer, i) => (i === 0 ? answer : null)),
  );

  // Also save the reader inputs so the fixtures can be used without regenerating.
  writeFileSync(
    join(OUT_DIR, "template.json"),
    JSON.stringify(generated.template, null, 2),
  );
  if (generated.evaluation) {
    writeFileSync(
      join(OUT_DIR, "evaluation.json"),
      JSON.stringify(generated.evaluation, null, 2),
    );
  }
  writeFileSync(join(OUT_DIR, "marker.png"), Buffer.from(generated.markerBase64, "base64"));

  const complete = await readSheet(completePath);
  const one = await readSheet(onePath);

  console.log(`prova.pdf: ${pages} páginas, ${answers.length} questões`);
  console.log(`gabarito: ${answers.join(",")}`);
  console.log("cartao-completo  →", JSON.stringify(complete.result), "| nota:", complete.score);
  console.log("cartao-uma-correta →", JSON.stringify(one.result), "| nota:", one.score);

  if (complete.score !== answers.length) failures.push(`cartão completo deveria ter nota ${answers.length}, obteve ${complete.score}`);
  if (one.score !== 1) failures.push(`cartão com uma correta deveria ter nota 1, obteve ${one.score}`);
  answers.forEach((answer, i) => {
    if (complete.result?.[`q${i + 1}`] !== answer) failures.push(`completo q${i + 1}: esperado ${answer}, lido ${complete.result?.[`q${i + 1}`]}`);
  });
  if (one.result?.q1 !== answers[0]) failures.push(`uma-correta q1: esperado ${answers[0]}, lido ${one.result?.q1}`);
  for (let i = 2; i <= answers.length; i++) {
    if (one.result?.[`q${i}`] !== "") failures.push(`uma-correta q${i} deveria estar em branco, lido '${one.result?.[`q${i}`]}'`);
  }

  writeFileSync(
    join(OUT_DIR, "README.md"),
    `# Fixtures de teste

Gerado por \`npm run fixtures\` a partir de \`exemplo.txt\` + \`gabarito.txt\`.

| Arquivo | O que é | Resultado esperado no corretor |
|---|---|---|
| \`prova.pdf\` | Prova (${answers.length} questões) + cartão-resposta em branco | — |
| \`cartao-completo.png\` | Cartão com **todas as respostas corretas** | **nota ${answers.length}** |
| \`cartao-uma-correta.png\` | Cartão com **só a questão 1** respondida (correta) | **nota 1** |
| \`template.json\` | Template do cartão (opcional, para ferramentas externas) | — |
| \`evaluation.json\` | Gabarito (opcional) | — |
| \`marker.png\` | Marcador de canto (opcional) | — |

Gabarito: \`${answers.join(",")}\`

## Como usar

1. Abra o app: \`npm run dev\` → http://localhost:5173
2. Aba **2 · Corrigir cartão**.
3. Cole o gabarito \`${answers.join(",")}\` no campo **Gabarito**.
4. Envie \`cartao-completo.png\` e clique em **Processar** → nota ${answers.length}.
5. Envie \`cartao-uma-correta.png\` → nota 1, com as demais questões vazias.

O cartão tem um QR com a própria geometria, então o corretor não precisa que a prova
tenha sido gerada na mesma sessão.

Os PNGs estão a 200 DPI (o mesmo que uma digitalização); o PDF é vetorial e pode ser
impresso em 100% para gerar cartões reais.
`,
  );
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nFixtures em ./teste geradas e validadas.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
