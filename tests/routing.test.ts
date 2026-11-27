import { describe, expect, it } from "vitest";
import { compileDiagram } from "../src/compiler/compiler.js";
import { parseSpecification } from "../src/parser/yaml.js";
import { layoutAndRoute } from "../src/pipeline.js";
import { chooseSides, DEFAULT_ROUTER_OPTIONS, type RouterOptions } from "../src/routing/orthogonal.js";
import type { Edge } from "../src/diagram/model.js";
import { buildExample, closeApproaches, countCrossings, exampleSpec, isOrthogonal, onRoute, routeTouchesRect } from "./helpers.js";

function build(yaml: string, router?: RouterOptions) {
  const diagram = compileDiagram(parseSpecification(yaml), "d");
  return { diagram, ...layoutAndRoute(diagram, router ? { router } : {}) };
}

/** Edges drawn as one tree: they share a source or a target port. */
function related(edges: Edge[]) {
  const byId = new Map(edges.map((e) => [e.id, e]));
  return (a: string, b: string) => {
    const [ea, eb] = [byId.get(a)!, byId.get(b)!];
    return ea.source === eb.source || ea.target === eb.target;
  };
}

/** Every route is orthogonal, starts/ends exactly at its ports and avoids every table. */
function expectCleanRoutes(result: ReturnType<typeof build>) {
  const { routing, layout } = result;
  expect(routing.unrouted).toEqual([]);
  for (const route of routing.routes) {
    expect(isOrthogonal(route.points), route.edgeId).toBe(true);
    for (const table of layout.tables) {
      expect(routeTouchesRect(route, table.rect), `${route.edgeId} vs ${table.tableId}`).toBe(false);
    }
  }
}

const OBSTACLE_SPEC = `
message_types:
  - id: t
    fields: [{ id: a }, { id: b }, { id: c }]
  - id: big
    fields: [{ id: x1 }, { id: x2 }, { id: x3 }, { id: x4 }, { id: x5 }, { id: x6 }]
messages:
  - { id: src, type: t }
  - { id: wall, type: big }
programs:
  - id: p
    operations:
      - { id: o1, inputs: [src.a] }
      - { id: o2, inputs: [src.c] }
diagrams:
  - id: d
    placements:
      - { ref: src, row: 0, column: 0 }
      - { ref: wall, row: 0, column: 1 }
      - { ref: p, row: 0, column: 2 }
`;

describe("orthogonal router", () => {
  it("chooses port sides from the relative table positions", () => {
    const a = { x: 0, y: 0, width: 100, height: 50 };
    expect(chooseSides(a, { x: 200, y: 0, width: 100, height: 50 })).toEqual(["right", "left"]);
    expect(chooseSides(a, { x: -300, y: 0, width: 100, height: 50 })).toEqual(["left", "right"]);
    expect(chooseSides(a, { x: 0, y: 200, width: 100, height: 50 })).toEqual(["right", "right"]);
  });

  it("routes around a table placed between source and target", () => {
    const result = build(OBSTACLE_SPEC);
    expectCleanRoutes(result);
    const wall = result.layout.tables.find((t) => t.tableId === "wall")!.rect;
    for (const route of result.routing.routes) {
      // The direct horizontal line is blocked, so the route must leave the wall's vertical extent.
      expect(route.points.some((p) => p.y < wall.y || p.y > wall.y + wall.height)).toBe(true);
      expect(route.points[0]).toEqual(result.layout.ports.get(result.diagram.edges.find((e) => e.id === route.edgeId)!.source)!.point);
    }
  });

  it("starts and ends every edge at its ports with orthogonal segments", () => {
    const result = buildExample("book-order.yaml", "book_order_flow");
    expectCleanRoutes(result);
    const route = result.routing.routes.find((r) => r.edgeId === "order_intake.copy_member<-web_order.member_id")!;
    expect(route.points[0]).toEqual(result.layout.ports.get("web_order/member_id/R")!.point);
    expect(route.points.at(-1)).toEqual(result.layout.ports.get("order_intake/copy_member/L")!.point);
  });

  it("shares the trunk of a branch and marks the branch point", () => {
    const result = buildExample("book-order.yaml", "book_order_flow");
    const toStock = result.routing.routes.find((r) => r.edgeId === "stock_requester.copy_order_item<-order.order_id")!;
    const toPayment = result.routing.routes.find((r) => r.edgeId === "payment_requester.copy_order_id<-order.order_id")!;
    // Both leave the same port along the same first segment...
    expect(toStock.points[0]).toEqual(toPayment.points[0]);
    expect(toStock.points[1]!.y).toBe(toPayment.points[1]!.y);
    // ...and a junction dot is placed where they split.
    const onBoth = result.routing.junctions.filter((j) => onRoute(toStock.points, j) && onRoute(toPayment.points, j));
    expect(onBoth.length).toBeGreaterThan(0);
    // The branch is one net, and its junctions belong to it.
    expect(toStock.net).toBe(toPayment.net);
    for (const junction of onBoth) expect(junction.net).toBe(toStock.net);
  });

  it("does not mark plain crossings or unrelated parallel lines as junctions", () => {
    const result = build(`
message_types:
  - id: t
    fields: [{ id: a }, { id: b }]
messages:
  - { id: src, type: t }
  - { id: dst, type: t }
programs:
  - id: p
    operations:
      - { id: o1, inputs: [src.a], outputs: [dst.b] }
      - { id: o2, inputs: [src.b], outputs: [dst.a] }
diagrams:
  - id: d
    placements:
      - { ref: src, row: 0, column: 0 }
      - { ref: p, row: 0, column: 1 }
      - { ref: dst, row: 0, column: 2 }
`);
    expectCleanRoutes(result);
    expect(result.routing.junctions).toEqual([]);
  });

  it("handles vertically stacked and backward placements", () => {
    const result = build(`
message_types:
  - id: t
    fields: [{ id: a }, { id: b }]
messages:
  - { id: top, type: t }
  - { id: bottom, type: t }
  - { id: left, type: t }
programs:
  - id: p
    operations:
      - { id: down, inputs: [top.a], outputs: [bottom.a] }
      - { id: back, inputs: [top.b], outputs: [left.b] }
diagrams:
  - id: d
    placements:
      - { ref: left, row: 0, column: 0 }
      - { ref: top, row: 0, column: 1 }
      - { ref: p, row: 1, column: 1 }
      - { ref: bottom, row: 2, column: 1 }
`);
    expectCleanRoutes(result);
    const route = (id: string) => result.routing.routes.find((r) => r.edgeId === id)!;
    // Stacked: right side to right side.
    expect(route("p.down<-top.a").points[0]).toEqual(result.layout.ports.get("top/a/R")!.point);
    // p.down has both its input and its output on the right, so the side is split:
    // the input (from above) arrives a little above the row centre.
    const shared = result.layout.ports.get("p/down/R")!.point;
    const offset = DEFAULT_ROUTER_OPTIONS.sharedPortOffset;
    expect(route("p.down<-top.a").points.at(-1)).toEqual({ x: shared.x, y: shared.y - offset });
    expect(route("p.down->bottom.a").points[0]).toEqual({ x: shared.x, y: shared.y + offset });
    // Backward: target table is to the left, so the edge enters its right side.
    expect(route("p.back->left.b").points.at(-1)).toEqual(result.layout.ports.get("left/b/R")!.point);
  });

  it("splits a row side used by both incoming and outgoing edges so they do not overlap", () => {
    const result = build(`
message_types:
  - id: t
    fields: [{ id: a }, { id: b }]
messages:
  - { id: m, type: t }
programs:
  - id: writer
    operations:
      - { id: w, outputs: [m.a] }
  - id: reader
    operations:
      - { id: r, inputs: [m.a] }
diagrams:
  - id: d
    placements:
      - { ref: writer, row: 0, column: 0 }
      - { ref: m, row: 0, column: 1 }
      - { ref: reader, row: 1, column: 0 }
`);
    expectCleanRoutes(result);
    const route = (id: string) => result.routing.routes.find((r) => r.edgeId === id)!;
    const incoming = route("writer.w->m.a");
    const outgoing = route("reader.r<-m.a");
    const shared = result.layout.ports.get("m/a/L")!.point;
    const offset = DEFAULT_ROUTER_OPTIONS.sharedPortOffset;
    // The writer sits above the reader, so the incoming edge takes the upper port.
    expect(incoming.points.at(-1)).toEqual({ x: shared.x, y: shared.y - offset });
    expect(outgoing.points[0]).toEqual({ x: shared.x, y: shared.y + offset });
    for (const usage of [...result.routing.channelUsage.vertical, ...result.routing.channelUsage.horizontal]) {
      expect(usage.conflicts).toBe(0);
    }
  });

  it("keeps unrelated edges apart in the larger sample", () => {
    const result = buildExample("large-message.yaml", "large_message");
    expectCleanRoutes(result);
    for (const usage of [...result.routing.channelUsage.vertical, ...result.routing.channelUsage.horizontal]) {
      expect(usage.conflicts).toBe(0);
    }
    expect(closeApproaches(result.routing.routes, related(result.diagram.edges), DEFAULT_ROUTER_OPTIONS.minSeparation)).toEqual([]);
  }, 15_000);

  it("leaves a gap between unrelated lines running or bending next to each other", () => {
    const result = buildExample("book-order.yaml", "book_order_flow");
    expectCleanRoutes(result);
    expect(closeApproaches(result.routing.routes, related(result.diagram.edges), DEFAULT_ROUTER_OPTIONS.minSeparation)).toEqual([]);
    // Without the proximity cost the same diagram has lines a few pixels apart.
    const router = { ...DEFAULT_ROUTER_OPTIONS, proximityPenalty: 0, minSeparation: 0 };
    const crowded = layoutAndRoute(result.diagram, { router }).routing;
    expect(closeApproaches(crowded.routes, related(result.diagram.edges), DEFAULT_ROUTER_OPTIONS.minSeparation)).not.toEqual([]);
  });

  it("untangles crossings that sequential routing leaves behind", () => {
    const source = `
message_types:
  - id: t
    fields: [{ id: f1 }, { id: f2 }, { id: f3 }, { id: f4 }]
messages:
  - { id: m, type: t }
programs:
  - id: p
    operations:
      - { id: o1 }
      - { id: o2 }
      - { id: o3, inputs: [m.f1] }
      - { id: o4, inputs: [m.f2] }
diagrams:
  - id: d
    placements:
      - { ref: m, row: 0, column: 0 }
      - { ref: p, row: 0, column: 1 }
`;
    const greedy = build(source, { ...DEFAULT_ROUTER_OPTIONS, crossingRounds: 0 });
    const reduced = build(source);
    expect(greedy.routing.crossings).toBe(2);
    expect(reduced.routing.crossings).toBe(0);
    expectCleanRoutes(reduced);
    for (const result of [greedy, reduced]) {
      expect(countCrossings(result.routing.routes, related(result.diagram.edges))).toBe(result.routing.crossings);
    }
  });

  it("reduces crossings in the larger sample and reports them accurately", () => {
    const spec = exampleSpec("large-message.yaml");
    const diagram = compileDiagram(spec, "large_message");
    const greedy = layoutAndRoute(diagram, { router: { ...DEFAULT_ROUTER_OPTIONS, crossingRounds: 0 } }).routing;
    const reduced = layoutAndRoute(diagram).routing;
    expect(reduced.crossings).toBeLessThan(greedy.crossings / 2);
    expect(countCrossings(reduced.routes, related(diagram.edges))).toBe(reduced.crossings);
  }, 15_000);

  it("is deterministic", () => {
    const a = buildExample("book-order.yaml", "book_order_flow").routing;
    const b = buildExample("book-order.yaml", "book_order_flow").routing;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
