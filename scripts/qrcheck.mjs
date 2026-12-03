import { Jimp } from "jimp";
import jsQR from "jsqr";
import { readFileSync } from "node:fs";

const img = await Jimp.read(readFileSync("teste/cartao-completo.png"));
const { width, height, data } = img.bitmap;
console.log("full", width, height);

for (const target of [2400, 1600, 1200, 1000, 800]) {
  const scale = Math.min(1, target / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const copy = img.clone().resize({ w });
  const rgba = new Uint8ClampedArray(copy.bitmap.data);
  const t0 = performance.now();
  const code = jsQR(rgba, w, h, { inversionAttempts: "attemptBoth" });
  console.log(target, `(${w}x${h})`, code ? `OK ${performance.now()-t0|0}ms ${code.data}` : `FAIL ${performance.now()-t0|0}ms`);
}
