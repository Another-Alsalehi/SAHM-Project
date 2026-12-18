import type { Priority } from "@sahm/api-zod";

/**
 * Distinct marker / badge shapes per priority so colour is never the only signal.
 * Kept in sync across map pins, legend swatches, list badges, and popups.
 */
export const PRIORITY_SHAPE: Record<Priority, "diamond" | "square" | "circle" | "triangle"> = {
  critical: "diamond",
  high: "square",
  medium: "circle",
  low: "triangle",
};

/** Class suffix for CSS: pin-shape-diamond, pin-swatch-square, … */
export function priorityShapeClass(priority: Priority): string {
  return `pin-shape-${PRIORITY_SHAPE[priority]}`;
}
