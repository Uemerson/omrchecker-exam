/**
 * Browser regression test.
 * Serves dist/, opens it in headless Chromium and runs the bundled samples,
 * asserting the answers read by the TypeScript port.
 *
 * Usage: npm run test:browser
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const PORT = 4185;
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
const failures = [];

page.on("pageerror", (e) => failures.push(`pageerror: ${e.message}`));

async function runSample(name) {
  const labels = await page.$$eval("#samples button", (els) => els.map((e) => e.textContent));
  const idx = labels.findIndex((l) => l?.includes(name));
  if (idx < 0) throw new Error(`Sample '${name}' not found: ${labels.join(" | ")}`);
  await page.evaluate(() => {
    window.__result = undefined;
  });
  await page.locator("#samples button").nth(idx).click();
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 120000 });
  await sleep(200);
  return page.evaluate(() => ({
    result: window.__result,
    score: window.__score,
    status: document.querySelector("#status")?.textContent,
    png: window.__png,
  }));
}

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });

  const sample5 = await runSample("Sample 5");
  console.log("Sample 5:", sample5.status, "| score:", sample5.score);
  console.log(JSON.stringify(sample5.result));

  const sample4 = await runSample("Sample 4");
  console.log("Sample 4:", sample4.status, "| score:", sample4.score);
  console.log(JSON.stringify(sample4.result));

  // Sample 4 is a filled sheet whose answers match evaluation.json exactly.
  const expected4 = {
    q1: "B", q2: "D", q3: "C", q4: "B", q5: "D", q6: "C",
    q7: "BC", q8: "A", q9: "C", q10: "D", q11: "C",
  };
  for (const [k, v] of Object.entries(expected4)) {
    if (sample4.result?.[k] !== v) failures.push(`sample4.${k}: expected '${v}', got '${sample4.result?.[k]}'`);
  }
  if (sample4.score !== 33) failures.push(`sample4 score: expected 33, got ${sample4.score}`);

  // Sample 5 is a *student* sheet: these are the marks visible on the scan.
  const expected5 = { q1: "D", q2: "C", q3: "A", q4: "C", q5: "B", q18: "AD", q22: "" };
  for (const [k, v] of Object.entries(expected5)) {
    if (sample5.result?.[k] !== v) failures.push(`sample5.${k}: expected '${v}', got '${sample5.result?.[k]}'`);
  }
  if (sample5.result?.Roll !== "E204420102") {
    failures.push(`sample5.Roll: expected 'E204420102', got '${sample5.result?.Roll}'`);
  }

  for (const [name, data] of [["sample5", sample5], ["sample4", sample4]]) {
    if (data.png) writeFileSync(`/tmp/opencode/${name}.png`, Buffer.from(data.png.split(",")[1], "base64"));
  }
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nAll browser assertions passed.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
