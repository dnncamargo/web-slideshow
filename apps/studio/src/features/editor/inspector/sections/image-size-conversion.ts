import {
  parseAuthoringLength,
  type AuthoringLengthUnit,
} from "@web-slideshow/theme/element-style-defaults";

export type ImageDimensionAxis = "width" | "height";

export interface ImageDimensionGeometry {
  referencePx?: number;
  currentPx?: number;
}

export function convertImageDimension(
  value: number | string,
  targetUnit: AuthoringLengthUnit,
  referencePx: number | undefined,
): number | undefined {
  const parsed = parseAuthoringLength(value);
  if (!parsed) return undefined;
  if (parsed.unit === targetUnit) return parsed.value;
  if (parsed.unit !== "%" && parsed.unit !== "px") return undefined;
  if (targetUnit !== "%" && targetUnit !== "px") return undefined;
  if (referencePx === undefined || !Number.isFinite(referencePx) || referencePx <= 0) {
    return undefined;
  }

  const converted = parsed.unit === "%"
    ? parsed.value * referencePx / 100
    : parsed.value / referencePx * 100;
  return Number.isFinite(converted) ? converted : undefined;
}
