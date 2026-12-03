/**
 * OpenCV.js loader.
 *
 * Two pitfalls of this bundle:
 * 1. It is UMD and does `root.cv = factory(this)`; under an ESM import `this`
 *    is undefined, so we load it as a classic <script> instead (root === window).
 * 2. The module object is a *thenable* (`then(cb)` from emscripten). Resolving a
 *    Promise with it triggers infinite thenable adoption and freezes the event
 *    loop, so we strip `then` before resolving.
 */
import type { Cv } from "./types";

const DEFAULT_SRC = "vendor/opencv.js";
const INIT_TIMEOUT_MS = 180_000;

/** Makes the emscripten module a plain object (no more thenable adoption). */
function asPlainObject(mod: any): any {
  if (mod && typeof mod.then === "function") {
    try {
      mod.then = undefined;
    } catch {
      /* non-writable in some builds */
    }
  }
  return mod;
}

function waitForModule(mod: any): Promise<Cv> {
  if (mod?.Mat) return Promise.resolve(asPlainObject(mod));

  return new Promise<Cv>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("OpenCV.js did not initialise in time"));
      }
    }, INIT_TIMEOUT_MS);
    if (typeof (timer as any).unref === "function") (timer as any).unref();

    const finish = (cv: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const resolved = cv?.Mat ? cv : mod;
      if (!resolved?.Mat) {
        reject(new Error("OpenCV.js initialised without a Mat constructor"));
        return;
      }
      resolve(asPlainObject(resolved));
    };

    try {
      if (typeof mod?.then === "function") {
        // Do NOT touch onRuntimeInitialized: emscripten's `then` installs its
        // own wrapper there and we would clobber it.
        mod.then((cv: any) => finish(cv ?? mod));
      } else if (mod) {
        mod.onRuntimeInitialized = () => finish(mod);
      } else {
        reject(new Error("OpenCV.js global not found"));
      }
    } catch (error) {
      reject(error as Error);
    }
  });
}

let ready: Promise<Cv> | null = null;

export function loadOpenCV(src: string = DEFAULT_SRC): Promise<Cv> {
  if (ready) return ready;
  ready = (async () => {
    const globalCv = (globalThis as any).cv;
    if (globalCv) return waitForModule(globalCv);

    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load OpenCV.js from '${src}'`));
      document.head.appendChild(script);
    });

    return waitForModule((globalThis as any).cv);
  })();
  return ready;
}

/** For pages that loaded opencv.js themselves via a <script> tag. */
export async function loadGlobalOpenCV(): Promise<Cv> {
  return waitForModule((globalThis as any).cv);
}
