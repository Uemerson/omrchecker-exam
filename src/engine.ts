/**
 * Engine facade: wires config + template + pre-processors + evaluation,
 * mirroring src/entry.py's per-image flow.
 */
import type {
  Cv,
  EvaluationJson,
  Mat,
  ProcessResult,
  TemplateJson,
  TuningConfig,
} from "./types";
import { withConfigDefaults, withTemplateDefaults } from "./config/defaults";
import { ImageInstanceOps } from "./core/omr";
import { buildTemplate, Template } from "./core/template";
import { EvaluationConfig, evaluateConcatenatedResponse } from "./core/evaluation";
import { getConcatenatedResponse } from "./utils/parsing";
import { sourceToGrayMat, ImageSource } from "./adapters/browser-image";

export interface EngineInput {
  cv: Cv;
  template: TemplateJson;
  config?: Partial<TuningConfig>;
  evaluation?: EvaluationJson;
  answerKeyCsv?: string;
  /** Resolves pre-processor assets (e.g. "omr_marker.jpg") to a grayscale Mat. */
  resolveAsset?: (path: string) => Promise<Mat>;
  relativeDir?: string;
}

export class OmrEngine {
  readonly cv: Cv;
  readonly tuningConfig: TuningConfig;
  readonly template: Template;
  readonly imageInstanceOps: ImageInstanceOps;
  readonly evaluationConfig?: EvaluationConfig;

  private constructor(
    cv: Cv,
    tuningConfig: TuningConfig,
    template: Template,
    imageInstanceOps: ImageInstanceOps,
    evaluationConfig?: EvaluationConfig,
  ) {
    this.cv = cv;
    this.tuningConfig = tuningConfig;
    this.template = template;
    this.imageInstanceOps = imageInstanceOps;
    this.evaluationConfig = evaluationConfig;
  }

  static async create(input: EngineInput): Promise<OmrEngine> {
    const tuningConfig = withConfigDefaults(input.config);
    const imageInstanceOps = new ImageInstanceOps(input.cv, tuningConfig);
    const template = await buildTemplate(
      withTemplateDefaults(input.template),
      tuningConfig,
      input.cv,
      imageInstanceOps,
      {
        resolveAsset: input.resolveAsset,
        relativeDir: input.relativeDir,
      },
    );
    const evaluationConfig = input.evaluation
      ? new EvaluationConfig(
          input.evaluation,
          template.global_empty_val,
          input.answerKeyCsv,
        )
      : undefined;

    return new OmrEngine(input.cv, tuningConfig, template, imageInstanceOps, evaluationConfig);
  }

  /** Processes an already-loaded grayscale Mat. Does not delete the input. */
  processMat(inputMat: Mat, name = "omr"): ProcessResult {
    this.imageInstanceOps.resetAllSaveImg();

    const preprocessed = this.imageInstanceOps.applyPreprocessors(name, inputMat, this.template);
    if (preprocessed === null) {
      return {
        response: {},
        concatenated: {},
        finalMarked: new this.cv.Mat(),
        multiMarked: false,
        multiRoll: false,
        error: "Pre-processor failed (markers/page not found)",
      };
    }

    try {
      const read = this.imageInstanceOps.readOmrResponse(this.template, preprocessed, name);
      const concatenated = getConcatenatedResponse(read.response, this.template);

      let score: number | undefined;
      let explanation: ProcessResult["explanation"];
      if (this.evaluationConfig) {
        try {
          const evaluated = evaluateConcatenatedResponse(concatenated, this.evaluationConfig);
          score = evaluated.score;
          explanation = this.evaluationConfig.should_explain_scoring
            ? evaluated.explanation.map((row) => [
                row.question,
                row.marked,
                row.answers,
                row.verdict,
                String(row.delta),
                String(row.score),
                ...(row.section ? [row.section] : []),
              ])
            : undefined;
        } catch (error) {
          return {
            ...read,
            concatenated,
            error: `Evaluation failed: ${(error as Error).message}`,
          };
        }
      }

      return { ...read, concatenated, score, explanation };
    } finally {
      preprocessed.delete();
    }
  }

  /** Loads any browser image source, processes it and frees the temporary Mat. */
  async processImage(source: ImageSource, name = "omr", maxDim = 2400): Promise<ProcessResult> {
    const mat = await sourceToGrayMat(this.cv, source, maxDim);
    try {
      return this.processMat(mat, name);
    } finally {
      mat.delete();
    }
  }

  /** Debug image stacks (only populated when outputs.save_image_level > 0). */
  getDebugStack(level: number): Mat[] {
    return this.imageInstanceOps.getSaveImg(level);
  }

  dispose(): void {
    this.imageInstanceOps.resetAllSaveImg();
  }
}
