/**
 * Multi-sheet exams: more than 250 questions generate several answer sheets,
 * and the corrector processes one sheet at a time (Folha 1, Folha 2, ...).
 *
 * Usage: npm run test:multisheet
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { Jimp } from "jimp";

const PORT = 4200;
const PAGE_WIDTH = 595;
const PAGE_INSET = 42;
const BUBBLE = 10;
const GAP = 3.5;
const TOTAL = 260;
const KEY = [...Array(250).fill("A"), ...Array(10).fill("B")];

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
    const position = layout.positions[index];
    for (const letter of token) {
      const optionIndex = "ABCDEFGH".indexOf(letter);
      const pageX = PAGE_INSET + position.x + optionIndex * (BUBBLE + GAP) + BUBBLE / 2;
      const pageY = PAGE_INSET + position.y + BUBBLE / 2;
      fillDisk(pageX * scale, pageY * scale, (BUBBLE / 2 - 0.6) * scale);
    }
  });
  await image.write(outPath);
}

async function readSheet(path) {
  await page.evaluate(() => {
    window.__result = undefined;
    window.__score = undefined;
  });
  await page.setInputFiles("#f-image", path);
  await sleep(400);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 180000 });
  await sleep(200);
  return page.evaluate(() => ({
    result: window.__result,
    score: window.__score,
    status: document.querySelector("#status")?.textContent,
  }));
}

const failures = [];
try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });
  await page.locator('[data-tab="correct"]').click();

  const questions = Array.from(
    { length: TOTAL },
    (_, i) => `? Questão ${i + 1}\nA) a\nB) b\nC) c\nD) d\nE) e`,
  ).join("\n");
  const generated = await page.evaluate(
    async ({ text, key }) =>
      window.__generateExam({
        title: "Prova de 260 questões",
        questions: text,
        answerKey: key.join(","),
        blankSheets: 1,
      }),
    { text: questions, key: KEY },
  );

  console.log("folhas do cartão:", generated.sheets, "| layouts:", generated.layouts.map((l) => l.count));
  if (generated.sheets !== 2) failures.push(`esperado 2 folhas, veio ${generated.sheets}`);
  if (generated.layouts[1]?.count !== 10) failures.push(`folha 2 deveria ter 10 questões`);

  const dir = mkdtempSync(join(tmpdir(), "omr-multi-"));
  const pdfPath = join(dir, "exam.pdf");
  writeFileSync(pdfPath, Buffer.from(generated.pdfBase64, "base64"));
  const info = execFileSync("pdfinfo", [pdfPath]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);
  console.log(`PDF: ${pages} páginas (fim = 2 folhas de cartão)`);

  // Last page = sheet 2 (10 questions), second to last = sheet 1 (250).
  execFileSync("pdftoppm", ["-png", "-r", "200", "-f", String(pages), "-l", String(pages), pdfPath, join(dir, "s2")]);
  execFileSync("pdftoppm", ["-png", "-r", "200", "-f", String(pages - 1), "-l", String(pages - 1), pdfPath, join(dir, "s1")]);
  const files = readdirSync(dir);
  const sheet2 = join(dir, files.find((f) => f.startsWith("s2") && f.endsWith(".png")));
  const sheet1 = join(dir, files.find((f) => f.startsWith("s1") && f.endsWith(".png")));

  const sheet1Filled = join(dir, "sheet1-filled.png");
  const sheet2Filled = join(dir, "sheet2-filled.png");
  await fillSheet(generated.layouts[0], sheet1, sheet1Filled, Array(250).fill("A"));
  await fillSheet(generated.layouts[1], sheet2, sheet2Filled, Array(10).fill("B"));

  await page.fill("#key-input", KEY.join(","));
  await sleep(300);

  const first = await readSheet(sheet1Filled);
  console.log(`folha 1 → ${first.status} | nota ${first.score}`);
  if (first.score !== 250) failures.push(`folha 1: esperado 250, veio ${first.score}`);

  const second = await readSheet(sheet2Filled);
  console.log(`folha 2 → ${second.status} | nota ${second.score}`);
  if (second.score !== 10) failures.push(`folha 2: esperado 10, veio ${second.score}`);
  if (second.result?.q1 !== "B") failures.push(`folha 2 q1: esperado B, veio '${second.result?.q1}'`);

  const total = await page.textContent("#total-score");
  console.log("total acumulado:", total);
  if (!total?.includes("260")) failures.push(`total deveria somar 260, veio '${total}'`);

  // Batch: pick both sheets at once and process them in order.
  await page.evaluate(() => {
    window.__result = undefined;
  });
  await page.setInputFiles("#f-image", [sheet1Filled, sheet2Filled]);
  await sleep(300);
  await page.locator("#run").click();
  await page.waitForFunction(
    () => (document.querySelector("#status")?.textContent ?? "").startsWith("Lote concluído"),
    null,
    { timeout: 180000 },
  );
  const batch = await page.textContent("#total-score");
  console.log("lote com 2 arquivos →", batch);
  if (!batch?.includes("260")) failures.push(`lote deveria somar 260, veio '${batch}'`);

  // A sheet from another exam must be rejected (deterministic QR).
  await page.evaluate(() => {
    window.__result = undefined;
  });
  await page.setInputFiles("#f-image", "tests/single-sheet/sheet-100.png");
  await sleep(300);
  await page.locator("#run").click();
  await page.waitForFunction(
    () => (document.querySelector("#status")?.textContent ?? "").includes("outra prova"),
    null,
    { timeout: 60000 },
  );
  console.log("prova errada →", await page.textContent("#status"));

  // Navigation between processed sheets.
  const position2 = await page.textContent("#result-position");
  await page.locator("#result-prev").click();
  await sleep(100);
  const position1 = await page.textContent("#result-position");
  const score1 = await page.textContent("#score");
  console.log(`navegação: ${position2} → ${position1} (${score1})`);
  if (!position2?.includes("2 / 2")) failures.push(`posição inicial deveria ser 2 / 2, veio '${position2}'`);
  if (!position1?.includes("1 / 2")) failures.push(`após ‹ deveria ser 1 / 2, veio '${position1}'`);
  if (!score1?.includes("250")) failures.push(`folha 1 deveria mostrar 250, veio '${score1}'`);
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nMúltiplas folhas: OK.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
