/**
 * Reproduces exactly the manual flow a user follows with the generated card:
 *   1. load teste/template.json, evaluation.json and marker.png
 *   2. upload teste/cartao-completo.png    -> expect score 10
 *   3. upload teste/cartao-uma-correta.png -> expect score 1
 *
 * Usage: npm run test:fixtures   (requires `npm run fixtures` first)
 */
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const PORT = 4188;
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
  await sleep(600);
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

  await page.setInputFiles("#f-template", "teste/template.json");
  await sleep(400);
  await page.setInputFiles("#f-evaluation", "teste/evaluation.json");
  await sleep(400);
  await page.setInputFiles("#f-marker", "teste/marker.png");
  await page.waitForFunction(
    () => (document.querySelector("#status")?.textContent ?? "").includes("Template próprio carregado"),
    null,
    { timeout: 30000 },
  );
  console.log("template/evaluation/marker carregados");

  const complete = await processImage("teste/cartao-completo.png");
  console.log("cartao-completo  →", complete.status, "| nota:", complete.score);
  if (complete.score !== 10) failures.push(`cartao-completo: esperado 10, obtido ${complete.score}`);

  const one = await processImage("teste/cartao-uma-correta.png");
  console.log("cartao-uma-correta →", one.status, "| nota:", one.score);
  if (one.score !== 1) failures.push(`cartao-uma-correta: esperado 1, obtido ${one.score}`);
  if (one.result?.q2 !== "") failures.push(`q2 deveria estar vazia, veio '${one.result?.q2}'`);
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nFluxo manual dos fixtures: OK.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
