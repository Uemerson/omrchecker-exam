/**
 * Reproduces the user flow for the generated answer sheet:
 *   1. open the "Corrigir cartão" tab
 *   2. type the answer key (no need to generate the exam in the same session)
 *   3. upload teste/cartao-completo.png    -> expect score 10
 *   4. upload teste/cartao-uma-correta.png -> expect score 1
 *   5. reload the page (key persists) and read again -> expect 10
 *
 * Usage: npm run test:fixtures   (requires `npm run fixtures` first)
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const PORT = 4188;
const KEY = readFileSync("teste/exemplo/gabarito.txt", "utf8").trim();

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
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 120000 });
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
  console.log("gabarito informado:", KEY);

  const complete = await processImage("teste/exemplo/cartao-completo.png");
  console.log("cartao-completo  →", complete.status, "| nota:", complete.score);
  if (complete.score !== 10) failures.push(`cartao-completo: esperado 10, obtido ${complete.score}`);

  const one = await processImage("teste/exemplo/cartao-uma-correta.png");
  console.log("cartao-uma-correta →", one.status, "| nota:", one.score);
  if (one.score !== 1) failures.push(`cartao-uma-correta: esperado 1, obtido ${one.score}`);
  if (one.result?.q2 !== "") failures.push(`q2 deveria estar vazia, veio '${one.result?.q2}'`);

  // The key is stored: a reload must be enough to keep grading.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 120000 });
  const restoredKey = await page.inputValue("#key-input");
  if (restoredKey.replace(/\s/g, "") !== KEY.replace(/\s/g, "")) {
    failures.push(`gabarito não restaurado após reload ('${restoredKey}')`);
  }
  await page.locator('[data-tab="correct"]').click();
  const afterReload = await processImage("teste/exemplo/cartao-completo.png");
  console.log("após reload →", afterReload.status, "| nota:", afterReload.score);
  if (afterReload.score !== 10) failures.push(`após reload: esperado 10, obtido ${afterReload.score}`);

  // Max score: 10 questions with max 100 -> 10 points per question.
  await page.fill("#max-score", "100");
  const full100 = await processImage("teste/exemplo/cartao-completo.png");
  console.log("nota máxima 100 (todas certas) →", full100.score);
  if (full100.score !== 100) failures.push(`nota máxima 100: esperado 100, obtido ${full100.score}`);
  const one100 = await processImage("teste/exemplo/cartao-uma-correta.png");
  console.log("nota máxima 100 (1 certa) →", one100.score);
  if (one100.score !== 10) failures.push(`nota máxima 100 com 1 certa: esperado 10, obtido ${one100.score}`);
  await page.fill("#max-score", "");

  // The key is required: it also defines how many questions to read.
  await page.fill("#key-input", "");
  const disabled = await page.locator("#run").isDisabled();
  console.log("botão sem gabarito desabilitado:", disabled);
  if (!disabled) failures.push("Processar deveria ficar desabilitado sem gabarito");
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nFluxo do processador (gabarito independente): OK.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
