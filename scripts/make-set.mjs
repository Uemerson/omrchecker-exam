/**
 * Builds filled answer sheets for the big answer key in teste/grande.
 *   cartao-100.png      -> todas as respostas corretas
 *   cartao-parcial.png  -> metade das questões respondida de forma aleatória
 *   cartao-10.png       -> 10% de acertos
 *   cartao-30.png       -> 30% de acertos
 *
 * Usage: npm run fixtures:set
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { Jimp } from "jimp";

const OUT_DIR = join(process.cwd(), "teste", "grande");
const PORT = 4194;
const PAGE_WIDTH = 595;
const PAGE_INSET = 42;
const BUBBLE = 10;
const GAP = 3.5;

const keyText = readFileSync(join(OUT_DIR, "gabarito.txt"), "utf8").trim();
const answers = keyText.split(/[,\s]+/).filter(Boolean);
const total = answers.length;

// Deterministic PRNG so the fixtures are reproducible.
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

/** Random 1..3 letters from A-E, guaranteed different from the correct token. */
function wrongToken(correct) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const size = 1 + Math.floor(rand() * 3);
    const letters = shuffle(["A", "B", "C", "D", "E"]).slice(0, size).sort().join("");
    if (letters !== correct) return letters;
  }
  // Fallback: a single letter that is not the correct answer.
  return ["A", "B", "C", "D", "E"].find((letter) => letter !== correct) ?? "A";
}

function randomToken() {
  const size = 1 + Math.floor(rand() * 3);
  return shuffle(["A", "B", "C", "D", "E"]).slice(0, size).sort().join("");
}

const indexes = Array.from({ length: total }, (_, i) => i);

// Exactly `count` correct answers; the rest get a guaranteed wrong token.
function fixedShare(count) {
  const correctIndexes = new Set(shuffle(indexes).slice(0, count));
  return answers.map((answer, i) => (correctIndexes.has(i) ? answer : wrongToken(answer)));
}

// Half answered at random, the rest blank.
function partialShare() {
  const answered = new Set(shuffle(indexes).slice(0, Math.floor(total / 2)));
  return answers.map((answer, i) => (answered.has(i) ? randomToken() : null));
}

const variants = [
  { file: "cartao-100.png", label: "100% (todas corretas)", marked: answers, expected: total },
  { file: "cartao-parcial.png", label: "parcial aleatório (~50% respondido)", marked: partialShare(), expected: null },
  { file: "cartao-10.png", label: "10% de acertos", marked: fixedShare(Math.round(total * 0.1)), expected: Math.round(total * 0.1) },
  { file: "cartao-30.png", label: "30% de acertos", marked: fixedShare(Math.round(total * 0.3)), expected: Math.round(total * 0.3) },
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

async function readSheet(imagePath) {
  await page.evaluate(() => {
    window.__result = undefined;
    window.__score = undefined;
  });
  await page.setInputFiles("#f-image", imagePath);
  await sleep(400);
  await page.locator("#run").click();
  await page.waitForFunction(() => window.__result !== undefined, null, { timeout: 180000 });
  await sleep(200);
  return page.evaluate(() => ({ result: window.__result, score: window.__score }));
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
        title: "Prova grande (250 questões)",
        questions: text,
        answerKey: key,
        blankSheets: 1,
      }),
    { text: questions, key: keyText },
  );

  const dir = mkdtempSync(join(tmpdir(), "omr-set-"));
  const pdfPath = join(OUT_DIR, "prova.pdf");
  writeFileSync(pdfPath, Buffer.from(generated.pdfBase64, "base64"));

  const info = execFileSync("pdfinfo", [pdfPath]).toString();
  const pages = Number(/Pages:\s+(\d+)/.exec(info)?.[1] ?? 0);
  execFileSync("pdftoppm", ["-png", "-r", "200", "-f", String(pages), "-l", String(pages), pdfPath, join(dir, "sheet")]);
  const sheetName = readdirSync(dir).find((f) => f.startsWith("sheet") && f.endsWith(".png"));
  if (!sheetName) throw new Error("pdftoppm não gerou a imagem do cartão");
  const blankSheet = join(dir, sheetName);

  console.log(`prova.pdf: ${pages} páginas, ${total} questões, cartão em ${generated.layout.columns} colunas`);
  console.log(`gabarito: ${keyText}`);

  writeFileSync(
    join(OUT_DIR, "README.md"),
    `# Cartões de teste (${total} questões)

Gerado por \`npm run fixtures:set\` a partir de \`gabarito.txt\`.

| Arquivo | Preenchimento | Nota esperada |
|---|---|---|
${variants.map((v) => `| \`${v.file}\` | ${v.label} | ${v.expected ?? "aleatória"} |`).join("\n")}
| \`prova.pdf\` | prova + cartão em branco | — |

Gabarito: \`${keyText}\`

## Como corrigir

1. Aba **2 · Corrigir cartão**.
2. Cole o gabarito acima no campo **Gabarito**.
3. Envie o PNG e clique em **Processar**.

Sem gabarito o botão fica desabilitado — é ele que define as ${total} questões.
`,
  );

  for (const variant of variants) {
    const path = join(OUT_DIR, variant.file);
    await fillSheet(generated.layout, blankSheet, path, variant.marked);
    const read = await readSheet(path);
    console.log(`${variant.file}: ${read.status} | nota ${read.score}`);
    if (variant.expected !== null && read.score !== variant.expected) {
      failures.push(`${variant.file}: esperado ${variant.expected}, obtido ${read.score}`);
    }
    if (variant.file === "cartao-100.png") {
      answers.forEach((answer, i) => {
        if (read.result?.[`q${i + 1}`] !== answer) {
          failures.push(`cartao-100 q${i + 1}: esperado ${answer}, lido ${read.result?.[`q${i + 1}`]}`);
        }
      });
    }
  }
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
