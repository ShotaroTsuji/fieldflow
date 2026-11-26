import { readFileSync } from "node:fs";
import { compileDiagram } from "../src/compiler/compiler.js";
import type { Point, Rectangle, RoutedEdge } from "../src/diagram/model.js";
import { parseSpecification } from "../src/parser/yaml.js";
import { layoutAndRoute } from "../src/pipeline.js";

export function readExample(name: string): string {
  return readFileSync(new URL(`../examples/${name}`, import.meta.url), "utf8");
}

export function exampleSpec(name = "book-order.yaml") {
  return parseSpecification(readExample(name), name);
}

export function buildExample(name: string, diagramId: string) {
  const spec = exampleSpec(name);
  const diagram = compileDiagram(spec, diagramId);
  return { spec, diagram, ...layoutAndRoute(diagram) };
}

/** True if any point of the route, other than its two end points, lies in the closed rectangle. */
export function routeTouchesRect(route: RoutedEdge, rect: Rectangle): boolean {
  const points = route.points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const inside = (p: Point) => p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!;
    const b = points[k]!;
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (let t = 0; t <= length; t += 0.5) {
      const p = { x: a.x + (Math.sign(b.x - a.x) * t), y: a.y + (Math.sign(b.y - a.y) * t) };
      if ((p.x === first.x && p.y === first.y) || (p.x === last.x && p.y === last.y)) continue;
      if (inside(p)) return true;
    }
  }
  return false;
}

export function isOrthogonal(points: Point[]): boolean {
  return points.every((p, i) => i === 0 || p.x === points[i - 1]!.x || p.y === points[i - 1]!.y);
}

/** True if the point lies on one of the route's segments. */
export function onRoute(points: Point[], p: Point): boolean {
  return points.some((a, k) => {
    const b = points[k + 1];
    if (!b) return false;
    const within = (v: number, s: number, e: number) => v >= Math.min(s, e) && v <= Math.max(s, e);
    return (a.x === b.x && p.x === a.x && within(p.y, a.y, b.y)) || (a.y === b.y && p.y === a.y && within(p.x, a.x, b.x));
  });
}

/**
 * Count distinct points where a horizontal segment of one route passes through
 * the interior of a vertical segment of another, unrelated route (and vice versa).
 */
export function countCrossings(routes: RoutedEdge[], related: (a: string, b: string) => boolean): number {
  const segments = routes.flatMap((r) =>
    r.points.slice(1).map((b, k) => ({ id: r.edgeId, a: r.points[k]!, b })),
  );
  const horizontal = segments.filter((s) => s.a.y === s.b.y && s.a.x !== s.b.x);
  const vertical = segments.filter((s) => s.a.x === s.b.x && s.a.y !== s.b.y);
  const points = new Set<string>();
  for (const h of horizontal) {
    for (const v of vertical) {
      if (h.id === v.id || related(h.id, v.id)) continue;
      const x = v.a.x;
      const y = h.a.y;
      const strictly = (val: number, s: number, e: number) => val > Math.min(s, e) && val < Math.max(s, e);
      if (strictly(x, h.a.x, h.b.x) && strictly(y, v.a.y, v.b.y)) points.add(`${x},${y}`);
    }
  }
  return points.size;
}
