/**
 * Camera flow: opens the live camera (fake device), captures a frame and
 * enables the "Processar" button.
 *
 * Usage: npm run test:camera
 */
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const PORT = 4199;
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

const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const context = await browser.newContext({ permissions: ["camera"] });
const page = await context.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));

const failures = [];
try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 120000 });
  await page.locator('[data-tab="correct"]').click();

  await page.fill("#key-input", "A,B,C");
  await sleep(150);
  if (!(await page.locator("#run").isDisabled())) {
    failures.push("Processar deveria estar desabilitado antes da foto");
  }

  await page.locator("#camera-open").click();
  await page.waitForFunction(
    () => {
      const video = document.querySelector("#camera-video");
      return video instanceof HTMLVideoElement && video.videoWidth > 0;
    },
    null,
    { timeout: 20000 },
  );
  console.log("câmera aberta:", await page.evaluate(() => {
    const video = document.querySelector("#camera-video");
    return video ? `${video.videoWidth}x${video.videoHeight}` : "sem vídeo";
  }));

  await page.locator("#camera-shot").click();
  await page.waitForFunction(() => {
    const modal = document.querySelector("#camera-modal");
    return modal?.classList.contains("hidden");
  }, null, { timeout: 10000 });
  await sleep(200);

  const status = await page.textContent("#status");
  console.log("status:", status);
  if (!status?.includes("Foto capturada")) failures.push(`status inesperado: '${status}'`);
  if (await page.locator("#run").isDisabled()) {
    failures.push("Processar deveria estar habilitado após capturar a foto");
  }
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nCâmera: OK.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
