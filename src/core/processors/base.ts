/**
 * Ported from src/processors/manager.py (base classes).
 */
import type { Cv, Mat, TuningConfig } from "../../types";

export interface ProcessorContext {
  cv: Cv;
  tuningConfig: TuningConfig;
  relativeDir: string;
  /** Used for debug image stacks; loosely typed to avoid a circular import. */
  imageInstanceOps?: any;
  /** Pre-loaded grayscale assets (markers, reference images), keyed by path. */
  assets?: Map<string, Mat>;
}

export abstract class Processor {
  options: Record<string, any>;
  ctx: ProcessorContext;
  description = "UNKNOWN";

  constructor(options: Record<string, any> | undefined, ctx: ProcessorContext) {
    this.options = options ?? {};
    this.ctx = ctx;
  }

  get cv(): Cv {
    return this.ctx.cv;
  }

  get tuningConfig(): TuningConfig {
    return this.ctx.tuningConfig;
  }

  excludeFiles(): string[] {
    return [];
  }
}

export abstract class ImagePreprocessor extends Processor {
  abstract applyFilter(image: Mat, filePath: string): Mat | null;
}
