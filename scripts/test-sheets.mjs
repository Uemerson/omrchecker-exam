/**
 * Corrector regression using the fixtures in tests/:
 *   cartao-100.png -> 250/250
 *   cartao-30.png  -> 75/250
 *   cartao-10.png  -> 25/250
 *   nota máxima 100 -> 100 and 10
 *
 * Usage: npm run test:sheets   (requires `npm run fixtures:set` first)
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const PORT = 4188;
const KEY = readFileSync("tests/single-sheet/answer-key.txt", "utf8").trim();
const TOTAL = KEY.split(/[,\s]+/).filter(Boolean).length;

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

const failures = [];

async function processImage(path) {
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

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });

  await page.locator('[data-tab="correct"]').click();
  await page.fill("#key-input", KEY);
  console.log(`gabarito com ${TOTAL} questões`);

  const cases = [
    { file: "tests/single-sheet/sheet-100.png", expected: TOTAL },
    { file: "tests/single-sheet/sheet-30.png", expected: Math.round(TOTAL * 0.3) },
    { file: "tests/single-sheet/sheet-10.png", expected: Math.round(TOTAL * 0.1) },
  ];

  for (const item of cases) {
    const read = await processImage(item.file);
    console.log(`${item.file}: ${read.status} | nota ${read.score}`);
    if (read.score !== item.expected) {
      failures.push(`${item.file}: esperado ${item.expected}, obtido ${read.score}`);
    }
  }

  // Max score scales the whole exam.
  await page.fill("#max-score", "100");
  const full = await processImage("tests/single-sheet/sheet-100.png");
  console.log(`nota máxima 100 (100%) → ${full.score}`);
  if (full.score !== 100) failures.push(`nota máxima 100/100%: esperado 100, obtido ${full.score}`);
  const ten = await processImage("tests/single-sheet/sheet-10.png");
  console.log(`nota máxima 100 (10%) → ${ten.score}`);
  if (ten.score !== 10) failures.push(`nota máxima 100/10%: esperado 10, obtido ${ten.score}`);
  await page.fill("#max-score", "");
  const backToDefault = await processImage("tests/single-sheet/sheet-100.png");
  console.log(`sem nota máxima → ${backToDefault.score}`);
  if (backToDefault.score !== TOTAL) failures.push(`sem nota máxima: esperado ${TOTAL}, obtido ${backToDefault.score}`);

  // Key persists across reloads.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 120000 });
  const restored = (await page.inputValue("#key-input")).replace(/\s/g, "");
  if (restored !== KEY.replace(/\s/g, "")) failures.push("gabarito não restaurado após reload");
  await page.locator('[data-tab="correct"]').click();
  const afterReload = await processImage("tests/single-sheet/sheet-100.png");
  console.log(`após reload → ${afterReload.score}`);
  if (afterReload.score !== TOTAL) failures.push(`após reload: esperado ${TOTAL}, obtido ${afterReload.score}`);

  // Without a key the run button is disabled.
  await page.fill("#key-input", "");
  if (!(await page.locator("#run").isDisabled())) {
    failures.push("Processar deveria ficar desabilitado sem gabarito");
  }
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nCartões de teste: OK.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
