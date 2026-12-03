/**
 * Public API.
 */
export { OmrEngine, type EngineInput } from "./engine";
export { loadOpenCV, loadGlobalOpenCV } from "./opencv";
export { ImageInstanceOps } from "./core/omr";
export { Template, FieldBlock, Bubble, buildTemplate } from "./core/template";
export {
  AnswerMatcher,
  SectionMarkingScheme,
  EvaluationConfig,
  evaluateConcatenatedResponse,
} from "./core/evaluation";
export { ImageUtils } from "./utils/image-utils";
export {
  parseFields,
  parseFieldString,
  getConcatenatedResponse,
  parseAnswerKeyCsv,
} from "./utils/parsing";
export { CONFIG_DEFAULTS, withConfigDefaults, withTemplateDefaults } from "./config/defaults";
export { sourceToGrayMat, matToCanvas, matToDataUrl, type ImageSource } from "./adapters/browser-image";
export * from "./types";
export { generateExam, parseExamText, parseAnswerKey } from "./exam";
export type { ExamSpec, Question, GeneratedExam } from "./exam";
