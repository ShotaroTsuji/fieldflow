import { compileDiagram } from "./compiler/compiler.js";
import type { Specification } from "./domain/model.js";
import type { Diagram } from "./diagram/model.js";
import { layoutGrid, type GridLayout, type GridLayoutOptions } from "./layout/grid.js";
import { renderHtml, type RenderOptions } from "./renderer/html.js";
import {
  DEFAULT_ROUTER_OPTIONS,
  estimateLaneDemand,
  routeEdges,
  type RouterOptions,
  type RoutingInput,
  type RoutingResult,
} from "./routing/orthogonal.js";
import { formatDiagnostic, validateSpecification, type Diagnostic } from "./validation/validator.js";

export interface LayoutAndRoutingOptions extends Omit<GridLayoutOptions, "extraColumnGaps" | "extraRowGaps"> {
  router?: RouterOptions;
  /** Rounds of gap widening when channels run out of lanes. */
  maxExpansions?: number;
}

export interface LaidOutDiagram {
  layout: GridLayout;
  routing: RoutingResult;
}

function routingInput(diagram: Diagram, layout: GridLayout): RoutingInput {
  return {
    width: layout.width,
    height: layout.height,
    tables: layout.tables,
    ports: layout.ports,
    edges: diagram.edges,
    verticalChannels: layout.verticalChannels,
    horizontalChannels: layout.horizontalChannels,
  };
}

/**
 * Lay out the grid and route edges. Gaps between grid columns are first sized
 * from an estimate of the lanes they need; if a channel still runs out of lanes
 * after routing (edges overlap, or every lane is taken), that gap is widened a
 * little and the diagram is laid out and routed again.
 */
export function layoutAndRoute(diagram: Diagram, options: LayoutAndRoutingOptions = {}): LaidOutDiagram {
  const router = options.router ?? DEFAULT_ROUTER_OPTIONS;
  const maxExpansions = options.maxExpansions ?? 3;
  const extraRowGaps: number[] = [];
  const initial = layoutGrid(diagram, options);
  const extraColumnGaps = estimateLaneDemand(routingInput(diagram, initial)).map((lanes, i) => {
    const channel = initial.verticalChannels[i]!;
    const needed = (lanes + 1) * router.laneSpacing + 2 * router.clearance;
    return Math.max(0, needed - (channel.end - channel.start));
  });

  // Crossing reduction is the expensive part of routing and does not change
  // which channels are crowded, so it only runs once the layout is final.
  const sizing = { ...router, crossingRounds: 0 };
  const finish = (layout: GridLayout, routing: RoutingResult): LaidOutDiagram =>
    router.crossingRounds > 0 ? { layout, routing: routeEdges(routingInput(diagram, layout), router) } : { layout, routing };

  for (let round = 0; ; round++) {
    const layout = layoutGrid(diagram, { ...options, extraColumnGaps, extraRowGaps });
    const routing = routeEdges(routingInput(diagram, layout), sizing);
    if (round >= maxExpansions) return finish(layout, routing);

    const widen = (usage: RoutingResult["channelUsage"]["vertical"], extra: number[]) => {
      let changed = false;
      usage.forEach((u, i) => {
        if (u.conflicts === 0 && u.lanes < u.capacity) return;
        const missing = Math.min(8, Math.max(2, Math.ceil(u.conflicts / 8)));
        extra[i] = (extra[i] ?? 0) + missing * router.laneSpacing;
        changed = true;
      });
      return changed;
    };
    const widenedColumns = widen(routing.channelUsage.vertical, extraColumnGaps);
    const widenedRows = widen(routing.channelUsage.horizontal, extraRowGaps);
    if (!widenedColumns && !widenedRows) return finish(layout, routing);
  }
}

export class ValidationFailedError extends Error {
  constructor(readonly diagnostics: Diagnostic[]) {
    super(
      `Specification has errors:\n${diagnostics
        .filter((d) => d.severity === "error")
        .map((d) => `  ${formatDiagnostic(d)}`)
        .join("\n")}`,
    );
    this.name = "ValidationFailedError";
  }
}

export interface RenderedDiagram {
  diagramId: string;
  html: string;
  diagnostics: Diagnostic[];
  routing: RoutingResult;
}

/** Validate, compile, lay out, route and render one diagram of a specification. */
export function renderDiagram(
  spec: Specification,
  diagramId: string,
  options: LayoutAndRoutingOptions & Pick<RenderOptions, "nav"> = {},
): RenderedDiagram {
  const validation = validateSpecification(spec);
  if (!validation.ok) throw new ValidationFailedError(validation.diagnostics);
  if (!spec.diagrams.some((d) => d.id === diagramId)) {
    throw new Error(`unknown diagram "${diagramId}" (available: ${spec.diagrams.map((d) => d.id).join(", ") || "none"})`);
  }
  const diagram = compileDiagram(spec, diagramId);
  const { layout, routing } = layoutAndRoute(diagram, options);
  const notes = routing.unrouted.map((id) => `edge ${id}: no obstacle-free route found (drawn dashed)`);
  const html = renderHtml(diagram, layout, routing, options.nav ? { notes, nav: options.nav } : { notes });
  return { diagramId, html, diagnostics: validation.diagnostics, routing };
}
