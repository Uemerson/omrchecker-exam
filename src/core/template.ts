/**
 * Ported from src/template.py.
 */
import type { Cv, Mat, TuningConfig, TemplateJson, FieldBlockJson } from "../types";
import { FIELD_TYPES } from "../constants";
import { compareOutputColumns, parseFields } from "../utils/parsing";
import { ImageInstanceOps } from "./omr";
import { getProcessorClass, ImagePreprocessor } from "./processors/registry";

export class Bubble {
  x: number;
  y: number;
  field_label: string;
  field_type: string;
  field_value: string;

  constructor(pt: [number, number], fieldLabel: string, fieldType: string, fieldValue: string) {
    this.x = Math.round(pt[0]);
    this.y = Math.round(pt[1]);
    this.field_label = fieldLabel;
    this.field_type = fieldType;
    this.field_value = fieldValue;
  }

  toString(): string {
    return `[${this.x}, ${this.y}]`;
  }
}

export class FieldBlock {
  name: string;
  shift = 0;
  origin!: [number, number];
  bubble_dimensions!: [number, number];
  dimensions!: [number, number];
  parsed_field_labels!: string[];
  empty_val!: string;
  traverse_bubbles!: Bubble[][];

  constructor(blockName: string, fieldBlockObject: Record<string, any>) {
    this.name = blockName;
    this.setupFieldBlock(fieldBlockObject);
  }

  private setupFieldBlock(obj: Record<string, any>): void {
    this.parsed_field_labels = parseFields(`Field Block Labels: ${this.name}`, obj.fieldLabels);
    this.origin = obj.origin;
    this.empty_val = obj.emptyValue;
    this.bubble_dimensions = obj.bubbleDimensions;
    const { bubbleValues, bubblesGap, direction, fieldType, labelsGap } = obj;

    this.calculateBlockDimensions(this.bubble_dimensions, bubbleValues, bubblesGap, direction, labelsGap);
    this.generateBubbleGrid(bubbleValues, bubblesGap, direction, fieldType, labelsGap);
  }

  private calculateBlockDimensions(
    bubbleDimensions: [number, number],
    bubbleValues: string[],
    bubblesGap: number,
    direction: string,
    labelsGap: number,
  ): void {
    const [h, v] = direction === "vertical" ? [1, 0] : [0, 1];
    const valuesDimension = Math.trunc(
      bubblesGap * (bubbleValues.length - 1) + bubbleDimensions[h],
    );
    const fieldsDimension = Math.trunc(
      labelsGap * (this.parsed_field_labels.length - 1) + bubbleDimensions[v],
    );
    this.dimensions =
      direction === "vertical"
        ? [fieldsDimension, valuesDimension]
        : [valuesDimension, fieldsDimension];
  }

  private generateBubbleGrid(
    bubbleValues: string[],
    bubblesGap: number,
    direction: string,
    fieldType: string,
    labelsGap: number,
  ): void {
    const [h, v] = direction === "vertical" ? [1, 0] : [0, 1];
    this.traverse_bubbles = [];
    const leadPoint: [number, number] = [Number(this.origin[0]), Number(this.origin[1])];
    for (const fieldLabel of this.parsed_field_labels) {
      const bubblePoint: [number, number] = [...leadPoint];
      const fieldBubbles: Bubble[] = [];
      for (const bubbleValue of bubbleValues) {
        fieldBubbles.push(new Bubble([...bubblePoint] as [number, number], fieldLabel, fieldType, bubbleValue));
        bubblePoint[h] += bubblesGap;
      }
      this.traverse_bubbles.push(fieldBubbles);
      leadPoint[v] += labelsGap;
    }
  }

  toString(): string {
    return this.name;
  }
}

export interface TemplateBuildOptions {
  /** Resolves a relative asset path (markers, reference images) to a grayscale Mat. */
  resolveAsset?: (path: string) => Promise<Mat>;
  relativeDir?: string;
  /** For debug image stacks; usually the same ImageInstanceOps used by the engine. */
  imageInstanceOps?: ImageInstanceOps;
}

export class Template {
  path: string;
  image_instance_ops: ImageInstanceOps;
  cv: Cv;
  bubble_dimensions: [number, number];
  global_empty_val: string;
  options: Record<string, any>;
  page_dimensions: [number, number];
  output_columns: string[] = [];
  pre_processors: ImagePreprocessor[] = [];
  field_blocks: FieldBlock[] = [];
  all_parsed_labels = new Set<string>();
  custom_labels: Record<string, string[]> = {};
  non_custom_labels = new Set<string>();

  constructor(
    path: string,
    jsonObject: TemplateJson,
    tuningConfig: TuningConfig,
    cv: Cv,
    imageInstanceOps: ImageInstanceOps,
    preProcessors: ImagePreprocessor[],
  ) {
    this.path = path;
    this.cv = cv;
    this.image_instance_ops = imageInstanceOps;
    this.bubble_dimensions = jsonObject.bubbleDimensions;
    this.global_empty_val = jsonObject.emptyValue ?? "";
    this.options = jsonObject.options ?? {};
    this.page_dimensions = jsonObject.pageDimensions;
    this.pre_processors = preProcessors;

    this.parseOutputColumns(jsonObject.outputColumns);
    this.setupFieldBlocks(jsonObject.fieldBlocks);
    this.parseCustomLabels(jsonObject.customLabels ?? {});

    if (this.output_columns.length === 0) {
      this.fillOutputColumns(
        Array.from(this.non_custom_labels),
        Object.keys(this.custom_labels),
      );
    }
    this.validateTemplateColumns(
      Array.from(this.non_custom_labels),
      Object.keys(this.custom_labels),
    );
  }

  private parseOutputColumns(outputColumns: string[]): void {
    this.output_columns = parseFields("Output Columns", outputColumns ?? []);
  }

  private setupFieldBlocks(fieldBlocks: Record<string, FieldBlockJson>): void {
    for (const [blockName, blockJson] of Object.entries(fieldBlocks)) {
      const obj = this.preFillFieldBlock(blockJson);
      const instance = new FieldBlock(blockName, obj);
      this.field_blocks.push(instance);
      this.validateParsedLabels(obj.fieldLabels, instance);
    }
  }

  private preFillFieldBlock(obj: FieldBlockJson): Record<string, any> {
    let merged: Record<string, any>;
    if (obj.fieldType) {
      if (!FIELD_TYPES[obj.fieldType]) {
        throw new Error(`Unknown fieldType '${obj.fieldType}' in block '${JSON.stringify(obj.fieldLabels)}'`);
      }
      merged = { ...FIELD_TYPES[obj.fieldType], ...obj };
    } else {
      merged = { ...obj, fieldType: "__CUSTOM__" };
    }
    return {
      direction: "vertical",
      emptyValue: this.global_empty_val,
      bubbleDimensions: this.bubble_dimensions,
      ...merged,
    };
  }

  private validateParsedLabels(fieldLabels: string[], block: FieldBlock): void {
    const parsedSet = new Set(block.parsed_field_labels);
    for (const label of parsedSet) {
      if (this.all_parsed_labels.has(label)) {
        throw new Error(
          `The field strings for field block ${block.name} overlap with other existing fields (${label})`,
        );
      }
    }
    parsedSet.forEach((l) => this.all_parsed_labels.add(l));

    const [pageWidth, pageHeight] = this.page_dimensions;
    const [blockWidth, blockHeight] = block.dimensions;
    const [startX, startY] = block.origin;
    if (startX + blockWidth >= pageWidth || startY + blockHeight >= pageHeight || startX < 0 || startY < 0) {
      throw new Error(
        `Overflowing field block '${block.name}' with origin ${block.origin} and dimensions ${block.dimensions} in template with dimensions ${this.page_dimensions}`,
      );
    }
  }

  private parseCustomLabels(customLabels: Record<string, string[]>): void {
    const allParsedCustomLabels = new Set<string>();
    this.custom_labels = {};
    for (const [customLabel, labelStrings] of Object.entries(customLabels)) {
      const parsedLabels = parseFields(`Custom Label: ${customLabel}`, labelStrings);
      this.custom_labels[customLabel] = parsedLabels;
      const parsedSet = new Set(parsedLabels);

      const missing = [...parsedSet].filter((l) => !this.all_parsed_labels.has(l)).sort();
      if (missing.length > 0) {
        throw new Error(
          `Missing field block label(s) in the given template for ${missing} from '${customLabel}'`,
        );
      }
      for (const label of parsedSet) {
        if (allParsedCustomLabels.has(label)) {
          throw new Error(
            `The field strings for custom label '${customLabel}' overlap with other existing custom labels`,
          );
        }
      }
      parsedLabels.forEach((l) => allParsedCustomLabels.add(l));
    }

    this.non_custom_labels = new Set(
      [...this.all_parsed_labels].filter((l) => !allParsedCustomLabels.has(l)),
    );
  }

  private fillOutputColumns(nonCustomColumns: string[], allCustomColumns: string[]): void {
    this.output_columns = [...nonCustomColumns, ...allCustomColumns].sort(compareOutputColumns);
  }

  private validateTemplateColumns(nonCustomColumns: string[], allCustomColumns: string[]): void {
    const outputSet = new Set(this.output_columns);
    const customSet = new Set(allCustomColumns);
    const missing = [...outputSet]
      .filter((c) => !customSet.has(c) && !this.all_parsed_labels.has(c))
      .sort();
    if (missing.length > 0) {
      throw new Error(`Some columns are missing in the field blocks for the given output columns: ${missing}`);
    }
  }

  toString(): string {
    return this.path;
  }
}

/** Builds a Template, pre-loading every asset its pre-processors need. */
export async function buildTemplate(
  jsonObject: TemplateJson,
  tuningConfig: TuningConfig,
  cv: Cv,
  imageInstanceOps: ImageInstanceOps,
  options: TemplateBuildOptions = {},
): Promise<Template> {
  const relativeDir = options.relativeDir ?? "";
  const assets = new Map<string, Mat>();

  if (options.resolveAsset) {
    for (const pp of jsonObject.preProcessors ?? []) {
      const paths: string[] = [];
      const rel = pp.options?.relativePath;
      const ref = pp.options?.reference;
      if (typeof rel === "string") paths.push(rel);
      if (typeof ref === "string") paths.push(ref);
      for (const p of paths) {
        if (!assets.has(p)) assets.set(p, await options.resolveAsset(p));
      }
    }
  }

  const preProcessors = (jsonObject.preProcessors ?? []).map((pp) => {
    const Cls = getProcessorClass(pp.name);
    return new Cls(pp.options ?? {}, {
      cv,
      tuningConfig,
      relativeDir,
      imageInstanceOps,
      assets,
    });
  });

  return new Template("template.json", jsonObject, tuningConfig, cv, imageInstanceOps, preProcessors);
}
