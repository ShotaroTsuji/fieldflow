import type { Point, RoutedEdge } from "../diagram/model.js";
import { COLORS } from "./style.js";
import { escapeHtml } from "./escape.js";

export interface SvgInput {
  width: number;
  height: number;
  routes: RoutedEdge[];
  junctions: Point[];
  /** Edge ids drawn with a fallback (non obstacle-free) path. */
  fallback?: string[];
}

const ARROW_KINDS = ["input", "output", "edge"] as const;

function markerId(kind: string): string {
  return `ff-arrow-${kind}`;
}

function pathData(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
}

export function renderSvg(input: SvgInput): string {
  const fallback = new Set(input.fallback ?? []);
  const color = (kind: string) => (kind === "input" ? COLORS.input : kind === "output" ? COLORS.output : COLORS.junction);
  const markers = ARROW_KINDS.map(
    (kind) =>
      `<marker id="${markerId(kind)}" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="${color(kind)}"/></marker>`,
  ).join("");

  const edges = input.routes
    .map((route) => {
      const kind = route.kind ?? "edge";
      const classes = ["ff-edge", kind, fallback.has(route.edgeId) ? "fallback" : ""].filter(Boolean).join(" ");
      return `<path class="${classes}" data-edge="${escapeHtml(route.edgeId)}" d="${pathData(route.points)}" marker-end="url(#${markerId(kind)})"/>`;
    })
    .join("\n");
  const junctions = input.junctions
    .map((p) => `<circle class="ff-junction" cx="${p.x}" cy="${p.y}" r="3.5"/>`)
    .join("\n");

  return [
    `<svg class="connections" xmlns="http://www.w3.org/2000/svg" width="${input.width}" height="${input.height}" viewBox="0 0 ${input.width} ${input.height}" aria-hidden="true">`,
    `<defs>${markers}</defs>`,
    `<g class="ff-edges">\n${edges}\n</g>`,
    `<g class="ff-junctions">\n${junctions}\n</g>`,
    `</svg>`,
  ].join("\n");
}
