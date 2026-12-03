/**
 * Copies the OpenCV.js UMD build into public/vendor so it can be loaded as a
 * classic script (an ESM import of the bundle breaks its UMD wrapper).
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

const src = resolve("node_modules/@techstark/opencv-js/dist/opencv.js");
const dst = resolve("public/vendor/opencv.js");

if (!existsSync(src)) {
  console.error(`[opencv] source not found: ${src}. Run 'npm install' first.`);
  process.exit(1);
}

mkdirSync(dirname(dst), { recursive: true });

const needsCopy =
  !existsSync(dst) || statSync(src).mtimeMs > statSync(dst).mtimeMs;

if (needsCopy) {
  copyFileSync(src, dst);
  console.log(`[opencv] copied to ${dst}`);
} else {
  console.log("[opencv] already up to date");
}
