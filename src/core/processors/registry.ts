/**
 * Ported from src/processors/manager.py (registry).
 */
import { ImagePreprocessor, Processor, ProcessorContext } from "./base";
import { GaussianBlur, Levels, MedianBlur } from "./builtins";
import { CropOnMarkers } from "./crop-on-markers";
import { CropPage } from "./crop-page";
import { FeatureBasedAlignment } from "./feature-based-alignment";

export type ProcessorClass = new (
  options: Record<string, any> | undefined,
  ctx: ProcessorContext,
) => ImagePreprocessor;

export const PROCESSOR_REGISTRY: Record<string, ProcessorClass> = {
  CropOnMarkers,
  CropPage,
  FeatureBasedAlignment,
  Levels,
  MedianBlur,
  GaussianBlur,
};

export function getProcessorClass(name: string): ProcessorClass {
  const cls = PROCESSOR_REGISTRY[name];
  if (!cls) {
    throw new Error(
      `Unknown preProcessor '${name}'. Available: ${Object.keys(PROCESSOR_REGISTRY).join(", ")}`,
    );
  }
  return cls;
}

export { Processor, ImagePreprocessor };
export type { ProcessorContext };
