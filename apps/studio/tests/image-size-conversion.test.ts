import { describe, expect, it } from "vitest";

import { convertImageDimension } from "../src/features/editor/inspector/sections/image-size-conversion";

describe("image dimension unit conversion", () => {
  it.each([
    ["50%", "px", 800, 400],
    [400, "%", 800, 50],
    ["50%", "px", 300, 150],
    [150, "%", 300, 50],
  ] as const)("converts %s to %s against a %s px reference", (value, unit, reference, expected) => {
    expect(convertImageDimension(value, unit, reference)).toBe(expected);
  });

  it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects an unavailable or invalid reference (%s)",
    (reference) => {
      expect(convertImageDimension("50%", "px", reference)).toBeUndefined();
    },
  );

  it("preserves the authored visual size in either direction without rounding", () => {
    const pixels = convertImageDimension("33.333333%", "px", 997);
    expect(pixels).toBe(33.333333 / 100 * 997);
    expect(convertImageDimension(pixels!, "%", 997)).toBeCloseTo(33.333333, 12);
  });
});
