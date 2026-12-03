/**
 * Browser regression test.
 * Serves dist/, opens it in headless Chromium and runs the bundled samples,
 * asserting the answers read by the TypeScript port.
 *
 * Usage: npm run test:browser
 */
import { spawn } from "node:child_process";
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

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });

  const sample5 = await page.evaluate(() => window.__runSample("sample5"));
  console.log("Sample 5 → score:", sample5.score);
  console.log(JSON.stringify(sample5.result));

  const sample4 = await page.evaluate(() => window.__runSample("sample4"));
  console.log("Sample 4 → score:", sample4.score);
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
