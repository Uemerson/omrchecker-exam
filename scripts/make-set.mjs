/**
 * Builds filled answer sheets from <dir>/gabarito.txt.
 *
 *   cartao-100       -> all answers correct
 *   cartao-parcial   -> ~half answered at random
 *   cartao-10        -> 10% correct
 *   cartao-30        -> 30% correct
 *
 * With more than 250 questions the exam has several sheets; each file is
 * suffixed with -folha-N and the score is validated by summing the sheets.
 *
 * Usage:
 *   node scripts/make-set.mjs tests
 *   node scripts/make-set.mjs tests/multifolha
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { Jimp } from "jimp";

const OUT_DIR = resolve(process.argv[2] ?? "tests");
const PORT = 4194 + Math.floor(Math.random() * 20);
const PAGE_WIDTH = 595;
const PAGE_INSET = 42;
const BUBBLE = 10;
const GAP = 3.5;

const keyText = readFileSync(join(OUT_DIR, "gabarito.txt"), "utf8").trim();
const answers = keyText.split(/[,\s]+/).filter(Boolean);
const total = answers.length;

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(12345);

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function wrongToken(correct) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const size = 1 + Math.floor(rand() * 3);
    const letters = shuffle(["A", "B", "C", "D", "E"]).slice(0, size).sort().join("");
    if (letters !== correct) return letters;
  }
  return ["A", "B", "C", "D", "E"].find((letter) => letter !== correct) ?? "A";
}

function randomToken() {
  const size = 1 + Math.floor(rand() * 3);
  return shuffle(["A", "B", "C", "D", "E"]).slice(0, size).sort().join("");
}

const indexes = Array.from({ length: total }, (_, i) => i);

function fixedShare(count) {
  const correctIndexes = new Set(shuffle(indexes).slice(0, count));
  return answers.map((answer, i) => (correctIndexes.has(i) ? answer : wrongToken(answer)));
}

function partialShare() {
  const answered = new Set(shuffle(indexes).slice(0, Math.floor(total / 2)));
  return answers.map((answer, i) => (answered.has(i) ? randomToken() : null));
}

const variants = [
  { name: "100", label: "100% (todas corretas)", marked: answers, expected: total },
  { name: "parcial", label: "parcial aleatório (~50% respondido)", marked: partialShare(), expected: null },
  { name: "10", label: "10% de acertos", marked: fixedShare(Math.round(total * 0.1)), expected: Math.round(total * 0.1) },
  { name: "30", label: "30% de acertos", marked: fixedShare(Math.round(total * 0.3)), expected: Math.round(total * 0.3) },
];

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

async function fillSheet(layout, basePath, outPath, markedStart, marked) {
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
  marked.forEach((token, localIndex) => {
    if (!token) return;
    const position = layout.positions[localIndex];
    if (!position) return;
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

async function readSheet(imagePath, sheetNumber) {
  await page.evaluate(() => {
    window.__result = undefined;
    window.__score = undefined;
  });
  if (await page.locator("#sheet-field").isVisible()) {
    await page.selectOption("#sheet-select", String(sheetNumber));
  }
  await page.setInputFiles("#f-image", imagePath);
  await sleep(350);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 180000 });
  await sleep(150);
  return page.evaluate(() => ({ result: window.__result, score: window.__score, status: document.querySelector("#status")?.textContent }));
}

const failures = [];
try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.__cvReady === true, null, { timeout: 180000 });
  await page.locator('[data-tab="correct"]').click();

  const questions = answers
    .map((_, i) => `? Questão ${i + 1}\nA) a\nB) b\nC) c\nD) d\nE) e`)
    .join("\n");

  const generated = await page.evaluate(
    async ({ text, key }) =>
      window.__generateExam({
        title: `Prova (${key.split(",").length} questões)`,
        questions: text,
        answerKey: key,
        blankSheets: 1,
      }),
    { text: questions, key: keyText },
  );

  const sheetCount = generated.sheets;
  const dir = mkdtempSync(join(tmpdir(), "omr-set-"));
  const pdfPath = join(OUT_DIR, "prova.pdf");
  writeFileSync(pdfPath, Buffer.from(generated.pdfBase64, "base64"));

  const info = execFileSync("pdfinfo", [pdfPath]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);
  for (let s = 0; s < sheetCount; s++) {
    const page = pages - sheetCount + 1 + s;
    execFileSync("pdftoppm", ["-png", "-r", "120", "-f", String(page), "-l", String(page), pdfPath, join(dir, `sheet${s + 1}`)]);
  }
  const files = readdirSync(dir);
  const blankSheets = Array.from({ length: sheetCount }, (_, s) => {
    const name = files.find((f) => f.startsWith(`sheet${s + 1}-`) && f.endsWith(".png"));
    if (!name) throw new Error(`folha ${s + 1} não rasterizada`);
    return join(dir, name);
  });

  console.log(`prova.pdf: ${pages} páginas, ${total} questões, ${sheetCount} folha(s)`);
  console.log(`gabarito: ${keyText.slice(0, 80)}${keyText.length > 80 ? "…" : ""}`);

  const readmeRows = [];
  for (const variant of variants) {
    let sum = 0;
    const outputs = [];
    for (let s = 0; s < sheetCount; s++) {
      const layout = generated.layouts[s];
      const start = layout.start;
      const slice = variant.marked.slice(start, start + layout.count);
      const name = sheetCount > 1
        ? `cartao-${variant.name}-folha-${s + 1}.png`
        : `cartao-${variant.name}.png`;
      const outPath = join(OUT_DIR, name);
      await fillSheet(layout, blankSheets[s], outPath, start, slice);
      outputs.push(name);
      const read = await readSheet(outPath, s + 1);
      sum += read.score ?? 0;
      if (variant.name === "100") {
        slice.forEach((answer, i) => {
          const got = read.result?.[`q${i + 1}`];
          if (answer && got !== answer) {
            failures.push(`${name} q${i + 1}: esperado ${answer}, lido ${got}`);
          }
        });
      }
    }
    console.log(`cartao-${variant.name}: nota ${sum}${variant.expected !== null ? ` (esperado ${variant.expected})` : ""}`);
    if (variant.expected !== null && sum !== variant.expected) {
      failures.push(`cartao-${variant.name}: esperado ${variant.expected}, obtido ${sum}`);
    }
    readmeRows.push(
      `| ${outputs.map((o) => `\`${o}\``).join(", ")} | ${variant.label} | ${variant.expected ?? "aleatória"} |`,
    );
  }

  writeFileSync(
    join(OUT_DIR, "README.md"),
    `# Cartões de teste (${total} questões, ${sheetCount} folha(s))

Gerado por \`npm run fixtures:set\` a partir de \`gabarito.txt\`.

| Arquivos | Preenchimento | Nota esperada |
|---|---|---|
${readmeRows.join("\n")}
| \`prova.pdf\` | prova + cartões em branco | — |

## Como corrigir

1. Aba **2 · Corrigir cartão**.
2. Cole o gabarito de \`gabarito.txt\`.
3. Escolha a **folha** no seletor.
4. Envie o PNG e clique em **Processar**. O total é somado entre as folhas.
`,
  );
} catch (error) {
  failures.push(`fatal: ${error.message}`);
} finally {
  if (failures.length) {
    console.error("\nFAILED:");
    failures.slice(0, 10).forEach((f) => console.error(" -", f));
    process.exitCode = 1;
  } else {
    console.log("\nCartões gerados e validados.");
  }
  await browser.close().catch(() => {});
  cleanup();
}
