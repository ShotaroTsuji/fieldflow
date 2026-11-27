import {
  portId,
  type Edge,
  type EdgeKind,
  type Junction,
  type Point,
  type Rectangle,
  type RoutedEdge,
  type Side,
} from "../diagram/model.js";
import { rectBottom, rectRight, type PortGeometry } from "../layout/geometry.js";
import type { Interval } from "../layout/grid.js";

/**
 * Orthogonal edge router.
 *
 * Builds a sparse grid from table edges (plus a clearance), port rows and
 * evenly spaced lanes in the free channels between tables, then routes each
 * edge with A* over (node, direction) states. Tables are hard obstacles.
 * Bends, crossings and overlaps are soft costs; segments already used by a
 * *compatible* edge (same source port = branch, same target port = merge) are
 * cheap so branches and merges share their trunk. Everything is iterated in a
 * fixed order, so identical input always yields identical routes.
 */

export interface RouterOptions {
  /** Minimum distance between a line and an unrelated table; also the port stub length. */
  clearance: number;
  /** Distance between neighbouring lanes in a channel. */
  laneSpacing: number;
  bendPenalty: number;
  crossingPenalty: number;
  /** Cost of running along a segment used by an unrelated edge. */
  overlapPenalty: number;
  /** Cost of touching (bending at / ending on) a node used by an unrelated edge. */
  touchPenalty: number;
  /**
   * Lines of unrelated edges closer than this (but not on the same coordinate)
   * look as if they touched, so running parallel to one, or bending next to
   * one, that close costs proximityPenalty.
   */
  minSeparation: number;
  proximityPenalty: number;
  /** Length multiplier for segments shared with a compatible edge. */
  shareFactor: number;
  /** Rounds of rip-up-and-reroute for edges that still overlap or touch unrelated edges. */
  rerouteRounds: number;
  /** Rounds of global crossing reduction (0 disables it). */
  crossingRounds: number;
  /**
   * Vertical distance from the row centre of the two ports a row side is split
   * into when it has both incoming and outgoing edges.
   */
  sharedPortOffset: number;
}

export const DEFAULT_ROUTER_OPTIONS: RouterOptions = {
  clearance: 12,
  laneSpacing: 10,
  bendPenalty: 24,
  crossingPenalty: 80,
  overlapPenalty: 5000,
  touchPenalty: 1500,
  minSeparation: 8,
  proximityPenalty: 400,
  shareFactor: 0.25,
  rerouteRounds: 4,
  crossingRounds: 3,
  sharedPortOffset: 5,
};

export interface RoutingInput {
  width: number;
  height: number;
  tables: Array<{ tableId: string; rect: Rectangle }>;
  ports: Map<string, PortGeometry>;
  edges: Edge[];
  verticalChannels: Interval[];
  horizontalChannels: Interval[];
}

export interface ChannelUsage {
  /** Distinct lane coordinates used by segments running along the channel. */
  lanes: number;
  /** Lanes the channel offers. */
  capacity: number;
  /** Unit segments / nodes where unrelated edges overlap or touch. */
  conflicts: number;
}

export interface RoutingResult {
  routes: RoutedEdge[];
  /** Points where compatible edges split or merge (drawn as dots). */
  junctions: Junction[];
  /** Edges for which no obstacle-free route was found (drawn with a fallback path). */
  unrouted: string[];
  /** Points where unrelated lines cross. */
  crossings: number;
  channelUsage: { vertical: ChannelUsage[]; horizontal: ChannelUsage[] };
}

// Directions: index into DX/DY. Bit (1 << d) marks a segment attached on side d of a node.
const RIGHT = 0;
const DOWN = 1;
const LEFT = 2;
const UP = 3;
const DX = [1, 0, -1, 0] as const;
const DY = [0, 1, 0, -1] as const;
const opposite = (d: number) => (d + 2) % 4;
const isHorizontal = (d: number) => d === RIGHT || d === LEFT;

interface ResolvedEdge {
  edge: Edge;
  index: number;
  source: PortGeometry;
  target: PortGeometry;
}

/** Choose which side of each row an edge attaches to, based on where the tables are. */
export function chooseSides(source: Rectangle, target: Rectangle): [Side, Side] {
  if (target.x >= rectRight(source)) return ["right", "left"];
  if (rectRight(target) <= source.x) return ["left", "right"];
  return ["right", "right"]; // stacked vertically: loop around the right-hand side
}

/** Pick the actual ports of every edge (see chooseSides). Edges whose rows are not laid out are dropped. */
function resolveEdgePorts(input: RoutingInput): ResolvedEdge[] {
  const rects = new Map(input.tables.map((t) => [t.tableId, t.rect]));
  const resolved: ResolvedEdge[] = [];
  for (const edge of input.edges) {
    const defaultSource = input.ports.get(edge.source);
    const defaultTarget = input.ports.get(edge.target);
    if (!defaultSource || !defaultTarget) continue;
    const [sourceSide, targetSide] = chooseSides(rects.get(defaultSource.tableId)!, rects.get(defaultTarget.tableId)!);
    const source = input.ports.get(portId(defaultSource.tableId, defaultSource.rowId, sourceSide));
    const target = input.ports.get(portId(defaultTarget.tableId, defaultTarget.rowId, targetSide));
    if (source && target) resolved.push({ edge, index: resolved.length, source, target });
  }
  return resolved;
}

/**
 * Estimate how many lanes each vertical channel needs, before routing.
 *
 * Considers edges entering a table's left side from the column directly to the
 * left. Edges sharing a source or target port are bundled (they may share a
 * lane); the demand is the largest number of bundles whose vertical extents
 * overlap at any height, i.e. the colouring number of the interval graph.
 */
export function estimateLaneDemand(input: RoutingInput): number[] {
  const edges = resolveEdgePorts(input).filter((e) => e.source.side === "right" && e.target.side === "left");
  return input.verticalChannels.map((channel) => {
    const local = edges.filter((e) => e.target.point.x === channel.end && e.source.point.x <= channel.start);
    // Union-find over edges sharing a port.
    const parent = local.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    const byPort = new Map<string, number>();
    local.forEach((e, i) => {
      for (const port of [`s:${e.source.portId}`, `t:${e.target.portId}`]) {
        const other = byPort.get(port);
        if (other === undefined) byPort.set(port, i);
        else parent[find(i)] = find(other);
      }
    });
    const extents = new Map<number, [number, number]>();
    local.forEach((e, i) => {
      const root = find(i);
      const lo = Math.min(e.source.point.y, e.target.point.y);
      const hi = Math.max(e.source.point.y, e.target.point.y);
      const current = extents.get(root);
      extents.set(root, current ? [Math.min(current[0], lo), Math.max(current[1], hi)] : [lo, hi]);
    });
    const events = [...extents.values()].flatMap(([lo, hi]) => [
      [lo, 1],
      [hi, -1],
    ]);
    events.sort((a, b) => a[0]! - b[0]! || b[1]! - a[1]!);
    let open = 0;
    let max = 0;
    for (const [, delta] of events) {
      open += delta!;
      max = Math.max(max, open);
    }
    return max;
  });
}

/**
 * A row side with both incoming and outgoing edges would have them all start
 * on the same stub, so it is split into two ports a little above and below the
 * row centre: one for the edges leaving it, one for the edges arriving. The
 * upper one goes to the edges whose other ends lie higher on average, which
 * keeps the two bundles from crossing near the row.
 */
function splitSharedPorts(edges: ResolvedEdge[], ports: Map<string, PortGeometry>, offset: number): Map<string, PortGeometry> {
  const outgoing = new Map<string, number[]>();
  const incoming = new Map<string, number[]>();
  for (const e of edges) {
    outgoing.set(e.source.portId, [...(outgoing.get(e.source.portId) ?? []), e.target.point.y]);
    incoming.set(e.target.portId, [...(incoming.get(e.target.portId) ?? []), e.source.point.y]);
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const result = new Map(ports);
  const replacements = new Map<string, { out: PortGeometry; in: PortGeometry }>();
  for (const [id, outs] of outgoing) {
    const ins = incoming.get(id);
    if (!ins || offset <= 0) continue;
    const port = ports.get(id)!;
    const outDy = mean(outs) < mean(ins) ? -offset : offset;
    const shifted = (suffix: string, dy: number): PortGeometry => {
      const split = { ...port, portId: `${id}#${suffix}`, point: { x: port.point.x, y: port.point.y + dy } };
      result.set(split.portId, split);
      return split;
    };
    replacements.set(id, { out: shifted("out", outDy), in: shifted("in", -outDy) });
    result.delete(id);
  }
  for (const e of edges) {
    e.source = replacements.get(e.source.portId)?.out ?? e.source;
    e.target = replacements.get(e.target.portId)?.in ?? e.target;
  }
  return result;
}

export function routeEdges(input: RoutingInput, options: RouterOptions = DEFAULT_ROUTER_OPTIONS): RoutingResult {
  return new Router(input, options).run();
}

class Router {
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly nx: number;
  private readonly ny: number;
  /** Grid indexes of the other coordinates closer than minSeparation, per x / y index. */
  private readonly nearX: number[][];
  private readonly nearY: number[][];
  private readonly hBlocked: Uint8Array;
  private readonly vBlocked: Uint8Array;
  private readonly portNode: Uint8Array;
  /** Node at the outer end of a port's stub -> ports owning it. Other edges should keep off. */
  private readonly stubEnd = new Map<number, string[]>();
  private readonly paths = new Map<number, number[]>();
  /** Segment key -> edge indexes. Horizontal keys are node ids; vertical keys are offset by node count. */
  private readonly segmentUse = new Map<number, number[]>();
  /** Node id -> [edge index, side mask] pairs. */
  private readonly nodeUse = new Map<number, Array<[number, number]>>();
  /** Number of edges on each segment key / node, so A* can skip the maps for free space. */
  private readonly segmentCount: Uint16Array;
  private readonly nodeCount: Uint16Array;
  /** 1 where a node is in stubEnd. */
  private readonly stubFlag: Uint8Array;
  private readonly resolved: ResolvedEdge[];
  /** Layout ports, with shared row sides split (see splitSharedPorts). */
  private readonly ports: Map<string, PortGeometry>;

  constructor(
    private readonly input: RoutingInput,
    private readonly options: RouterOptions,
  ) {
    const { clearance } = options;
    this.resolved = resolveEdgePorts(input);
    this.ports = splitSharedPorts(this.resolved, input.ports, options.sharedPortOffset);
    const xs = new Set<number>([0, input.width]);
    const ys = new Set<number>([0, input.height]);
    for (const { rect } of input.tables) {
      for (const x of [rect.x, rectRight(rect), rect.x - clearance, rectRight(rect) + clearance]) xs.add(x);
      for (const y of [rect.y, rectBottom(rect), rect.y - clearance, rectBottom(rect) + clearance]) ys.add(y);
    }
    for (const port of this.ports.values()) {
      xs.add(port.point.x);
      ys.add(port.point.y);
    }
    for (const channel of input.verticalChannels) for (const x of this.lanes(channel)) xs.add(x);
    for (const channel of input.horizontalChannels) for (const y of this.lanes(channel)) ys.add(y);

    this.xs = [...xs].filter((x) => x >= 0 && x <= input.width).sort((a, b) => a - b);
    this.ys = [...ys].filter((y) => y >= 0 && y <= input.height).sort((a, b) => a - b);
    this.nx = this.xs.length;
    this.ny = this.ys.length;
    this.nearX = neighbours(this.xs, options.minSeparation);
    this.nearY = neighbours(this.ys, options.minSeparation);
    const nodes = this.nx * this.ny;
    this.hBlocked = new Uint8Array(nodes);
    this.vBlocked = new Uint8Array(nodes);
    this.portNode = new Uint8Array(nodes);
    this.segmentCount = new Uint16Array(2 * nodes);
    this.nodeCount = new Uint16Array(nodes);
    this.stubFlag = new Uint8Array(nodes);

    const xIndex = new Map(this.xs.map((x, i) => [x, i]));
    const yIndex = new Map(this.ys.map((y, j) => [y, j]));
    // Every table edge is a grid line, so a unit segment is blocked exactly when it lies in the closed rectangle.
    for (const { rect } of input.tables) {
      const i0 = xIndex.get(rect.x)!;
      const i1 = xIndex.get(rectRight(rect))!;
      const j0 = yIndex.get(rect.y)!;
      const j1 = yIndex.get(rectBottom(rect))!;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          if (i < i1) this.hBlocked[j * this.nx + i] = 1;
          if (j < j1) this.vBlocked[j * this.nx + i] = 1;
        }
      }
    }
    for (const port of this.ports.values()) {
      const j = yIndex.get(port.point.y)!;
      this.portNode[this.node(xIndex.get(port.point.x)!, j)] = 1;
      const stubX = xIndex.get(port.point.x + (port.side === "right" ? clearance : -clearance));
      if (stubX !== undefined) {
        const node = this.node(stubX, j);
        this.stubEnd.set(node, [...(this.stubEnd.get(node) ?? []), port.portId]);
        this.stubFlag[node] = 1;
      }
    }
  }

  /** Evenly spaced lane coordinates inside a channel, keeping clearance from both ends. */
  private lanes(channel: Interval): number[] {
    const { clearance, laneSpacing } = this.options;
    const start = channel.start + clearance;
    const end = channel.end - clearance;
    if (end < start) return channel.end > channel.start ? [Math.round((channel.start + channel.end) / 2)] : [];
    // The outermost lanes coincide with the tables' clearance lines, so no two
    // candidate coordinates end up closer than the lane spacing.
    const count = Math.floor((end - start) / laneSpacing) + 1;
    if (count === 1) return [Math.round((start + end) / 2)];
    const step = (end - start) / (count - 1);
    return Array.from({ length: count }, (_, k) => Math.round(start + k * step));
  }

  private node(i: number, j: number): number {
    return j * this.nx + i;
  }

  run(): RoutingResult {
    const order = this.routingOrder();
    for (const edge of order) {
      const path = this.search(edge);
      if (path) this.occupy(edge.index, path);
    }
    // Rip up and reroute edges that ended up overlapping or touching unrelated edges:
    // with everything else in place they can usually find a clean lane.
    for (let round = 0; round < this.options.rerouteRounds; round++) {
      const conflicted = order.filter((e) => this.paths.has(e.index) && this.hasConflict(e.index));
      if (conflicted.length === 0) break;
      for (const edge of conflicted) {
        const previous = this.paths.get(edge.index)!;
        this.release(edge.index);
        this.occupy(edge.index, this.search(edge) ?? previous);
      }
    }
    this.reduceCrossings(order);

    const net = this.nets();
    const unrouted: string[] = [];
    const result: RoutedEdge[] = [];
    for (const edge of this.resolved) {
      const path = this.paths.get(edge.index);
      if (!path) unrouted.push(edge.edge.id);
      const points = path ? this.toPoints(path) : fallbackRoute(edge.source, edge.target, this.options.clearance);
      const routed: RoutedEdge = { edgeId: edge.edge.id, points, net: net[edge.index]! };
      const kind: EdgeKind | undefined = edge.edge.kind;
      if (kind) routed.kind = kind;
      result.push(routed);
    }
    return {
      routes: result,
      junctions: this.junctions(net),
      unrouted,
      crossings: this.score().crossings,
      channelUsage: this.channelUsage(result),
    };
  }

  /**
   * Global crossing reduction. Sequential routing only sees the edges routed
   * before it, so the first pass leaves avoidable crossings behind. Edges are
   * grouped into nets (edges linked by shared ports, i.e. branches and merges
   * that are drawn as one tree); each crossing net is ripped up and rerouted
   * with everything else in place, and each crossing pair of nets is rerouted
   * together in both orders, which lets two lines swap lanes. A move is kept
   * only if it lowers the global score (conflicts, then crossings, then
   * length and bends), so the result never gets worse and the loop terminates.
   */
  private reduceCrossings(order: ResolvedEdge[]): void {
    if (this.options.crossingRounds <= 0) return;
    const net = this.nets();
    const members = new Map<number, ResolvedEdge[]>();
    for (const edge of order) {
      const id = net[edge.index]!;
      members.set(id, [...(members.get(id) ?? []), edge]);
    }
    let current = this.score();
    // A move that failed is retried only once one of the nets it touches has
    // moved since; otherwise it would fail again.
    let clock = 0;
    const changedAt = new Map<number, number>();
    const failedAt = new Map<string, number>();
    const partners = (n: number) => this.crossingPairs(net, n).map(([, other]) => other);

    const tryMove = (nets: number[]): boolean => {
      const key = nets.join(",");
      const failed = failedAt.get(key);
      if (failed !== undefined) {
        const touched = [...nets, ...nets.flatMap(partners)];
        if (touched.every((n) => (changedAt.get(n) ?? -1) < failed)) return false;
      }
      const edges = nets.flatMap((n) => members.get(n) ?? []);
      const previous = edges.map((e) => this.paths.get(e.index));
      const window = this.windowAround(edges, previous);
      for (const e of edges) this.release(e.index);
      edges.forEach((e, k) => {
        const path = this.search(e, window) ?? previous[k];
        if (path) this.occupy(e.index, path);
      });
      const next = this.score();
      clock++;
      if (compareScores(next, current) < 0) {
        current = next;
        for (const n of nets) changedAt.set(n, clock);
        failedAt.delete(key);
        return true;
      }
      for (const e of edges) this.release(e.index);
      edges.forEach((e, k) => {
        const path = previous[k];
        if (path) this.occupy(e.index, path);
      });
      failedAt.set(key, clock);
      return false;
    };

    for (let round = 0; round < this.options.crossingRounds && current.crossings > 0; round++) {
      let improved = false;
      const involved = [...new Set(this.crossingPairs(net).flat())].sort((a, b) => a - b);
      for (const n of involved) if (tryMove([n])) improved = true;
      for (const [a, b] of this.crossingPairs(net)) {
        if (a === b || !partners(a).includes(b)) continue;
        if (tryMove([a, b]) || tryMove([b, a])) improved = true;
      }
      if (!improved) break;
    }
  }

  /**
   * Grid window around the current routes of the moved edges, with a margin of
   * a few lanes. Untangling crossings moves lines to neighbouring lanes, so the
   * search does not need the whole grid.
   */
  private windowAround(edges: ResolvedEdge[], paths: Array<number[] | undefined>): GridWindow {
    const margin = this.options.clearance + 4 * this.options.laneSpacing;
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const include = (x: number, y: number) => {
      [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
    };
    for (const e of edges) {
      include(e.source.point.x, e.source.point.y);
      include(e.target.point.x, e.target.point.y);
    }
    for (const path of paths) for (const node of path ?? []) include(this.xs[node % this.nx]!, this.ys[Math.floor(node / this.nx)]!);
    return [
      lowerBound(this.xs, x0 - margin),
      Math.min(this.nx - 1, upperBound(this.xs, x1 + margin) - 1),
      lowerBound(this.ys, y0 - margin),
      Math.min(this.ny - 1, upperBound(this.ys, y1 + margin) - 1),
    ];
  }

  /** Union-find over edges sharing a source or target port; returns each edge's net id (its smallest edge index). */
  private nets(): number[] {
    const parent = this.resolved.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    const byPort = new Map<string, number>();
    for (const e of this.resolved) {
      for (const port of [`s:${e.source.portId}`, `t:${e.target.portId}`]) {
        const other = byPort.get(port);
        if (other === undefined) byPort.set(port, e.index);
        else {
          const [a, b] = [find(e.index), find(other)];
          parent[Math.max(a, b)] = Math.min(a, b);
        }
      }
    }
    return this.resolved.map((e) => find(e.index));
  }

  /** Is the node a clean crossing of two unrelated edges? Calls back with each crossing pair. */
  private crossingsAt(node: number, visit: (a: number, b: number) => void): void {
    const users = this.nodeUse.get(node);
    if (!users || users.length < 2) return;
    const through = [(1 << LEFT) | (1 << RIGHT), (1 << UP) | (1 << DOWN)];
    for (const [ea, ma] of users) {
      if (ma !== through[0]) continue;
      for (const [eb, mb] of users) if (mb === through[1] && !this.compatible(ea, eb)) visit(ea, eb);
    }
  }

  /** Distinct pairs of nets that cross somewhere, sorted; optionally only those involving one net. */
  private crossingPairs(net: number[], only?: number): Array<[number, number]> {
    const pairs = new Map<string, [number, number]>();
    const nodes =
      only === undefined
        ? this.nodeUse.keys()
        : new Set(this.resolved.filter((e) => net[e.index] === only).flatMap((e) => this.paths.get(e.index) ?? []));
    for (const node of nodes) {
      this.crossingsAt(node, (ea, eb) => {
        const pair: [number, number] = [Math.min(net[ea]!, net[eb]!), Math.max(net[ea]!, net[eb]!)];
        if (only !== undefined && pair[0] !== only) pair.reverse();
        pairs.set(pair.join(","), pair);
      });
    }
    return [...pairs.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }

  /** Global quality of the current routes. Visual crossings are counted once per point. */
  private score(): RouteScore {
    const nodeCount = this.nx * this.ny;
    let conflicts = 0;
    let near = 0;
    let crossings = 0;
    let cost = 0;
    for (const [key, users] of this.segmentUse) {
      if (users.some((a, i) => users.some((b, k) => k > i && !this.compatible(a, b)))) conflicts++;
      // Each close pair of segments is counted from the lower key.
      for (const other of this.nearSegmentKeys(key)) {
        if (other > key && users.some((a) => this.unrelatedOnSegment(a, other))) near++;
      }
      const vertical = key >= nodeCount;
      const node = vertical ? key - nodeCount : key;
      const i = node % this.nx;
      const j = (node - i) / this.nx;
      cost += vertical ? this.ys[j + 1]! - this.ys[j]! : this.xs[i + 1]! - this.xs[i]!;
    }
    const straight = [(1 << LEFT) | (1 << RIGHT), (1 << UP) | (1 << DOWN)];
    for (const [node, users] of this.nodeUse) {
      let crossing = false;
      this.crossingsAt(node, () => (crossing = true));
      if (crossing) crossings++;
      const bent = new Set<number>();
      for (const [e, mask] of users) {
        if (!isBend(mask)) continue;
        bent.add(mask);
        if (this.nearUnrelatedNode(e, node)) near++;
      }
      cost += bent.size * this.options.bendPenalty;
      for (let a = 0; a < users.length; a++) {
        for (let b = a + 1; b < users.length; b++) {
          const [ea, ma] = users[a]!;
          const [eb, mb] = users[b]!;
          if (this.compatible(ea, eb)) continue;
          const clean = straight.includes(ma) && straight.includes(mb) && ma !== mb;
          if (!clean) conflicts++;
        }
      }
    }
    return { conflicts, near, crossings, cost };
  }

  /**
   * Route edges grouped by source port so branches are routed together, short
   * bundles first: they take the lanes next to their ports, and longer lines
   * then go around them instead of cutting through.
   */
  private routingOrder(): ResolvedEdge[] {
    const firstSeen = new Map<string, number>();
    const span = new Map<string, number>();
    for (const e of this.resolved) {
      if (!firstSeen.has(e.source.portId)) firstSeen.set(e.source.portId, e.index);
      const length = Math.abs(e.source.point.x - e.target.point.x) + Math.abs(e.source.point.y - e.target.point.y);
      span.set(e.source.portId, Math.max(span.get(e.source.portId) ?? 0, length));
    }
    return [...this.resolved].sort(
      (a, b) =>
        span.get(a.source.portId)! - span.get(b.source.portId)! ||
        firstSeen.get(a.source.portId)! - firstSeen.get(b.source.portId)! ||
        a.index - b.index,
    );
  }

  private compatible(a: number, b: number): boolean {
    const ea = this.resolved[a]!;
    const eb = this.resolved[b]!;
    return ea.source.portId === eb.source.portId || ea.target.portId === eb.target.portId;
  }

  private nodeOf(point: Point): number {
    return this.node(lowerBound(this.xs, point.x), lowerBound(this.ys, point.y));
  }

  /**
   * A* over (node, incoming direction) states. Returns the node sequence or
   * undefined. With a window, only nodes inside it (grid index ranges) are used.
   */
  private search(edge: ResolvedEdge, window?: GridWindow): number[] | undefined {
    const { nx, ny, xs, ys, options } = this;
    const start = this.nodeOf(edge.source.point);
    const goal = this.nodeOf(edge.target.point);
    const startDir = edge.source.side === "right" ? RIGHT : LEFT;
    const goalDir = edge.target.side === "right" ? LEFT : RIGHT; // arriving inwards
    const gx = xs[goal % nx]!;
    const gj = Math.floor(goal / nx);
    const gy = ys[gj]!;
    const [i0, i1, j0, j1] = window ?? [0, nx - 1, 0, ny - 1];
    // Lower bound on the remaining bends: reaching the goal row needs a vertical
    // run, and every edge arrives horizontally.
    const bendsLeft = (nj: number, d: number) => (isHorizontal(d) ? (nj === gj ? 0 : 2) : 1);
    const states = nx * ny * 4;
    const g = new Float64Array(states).fill(Infinity);
    const parent = new Int32Array(states).fill(-1);
    const heap = new StateHeap();
    const startState = start * 4 + startDir;
    g[startState] = 0;
    heap.push(startState, 0, 0);

    while (heap.size > 0) {
      const state = heap.pop();
      const cost = heap.lastG;
      if (cost > g[state]!) continue;
      const node = state >> 2;
      const dir = state & 3;
      if (node === goal) {
        if (dir !== goalDir) continue;
        const path: number[] = [];
        for (let s = state; s !== -1; s = parent[s]!) path.push(s >> 2);
        return path.reverse();
      }
      const i = node % nx;
      const j = (node - i) / nx;
      for (let nd = 0; nd < 4; nd++) {
        if (nd === opposite(dir)) continue;
        if (node === start && nd !== startDir) continue; // leave the port outwards
        const ni = i + DX[nd]!;
        const nj = j + DY[nd]!;
        if (ni < i0 || nj < j0 || ni > i1 || nj > j1) continue;
        const segment = this.segmentKey(i, j, nd);
        if (isHorizontal(nd) ? this.hBlocked[segment] : this.vBlocked[segment - nx * ny]) continue;
        const next = this.node(ni, nj);
        if (next === start || (this.portNode[next] && next !== goal)) continue;

        const length = Math.abs(xs[ni]! - xs[i]!) + Math.abs(ys[nj]! - ys[j]!);
        let step = this.segmentCount[segment] ? this.segmentCost(edge.index, segment, length) : length;
        if (this.nearUnrelatedSegment(edge.index, segment)) step += options.proximityPenalty;
        if (nd !== dir) {
          step += options.bendPenalty + (this.nodeCount[node] ? this.bendCost(edge.index, node) : 0);
          if (this.nearUnrelatedNode(edge.index, node)) step += options.proximityPenalty;
        }
        if (next !== goal && this.nodeCount[next]) step += this.arrivalCost(edge.index, next, nd);
        if (this.stubFlag[next]) {
          const stubOwners = this.stubEnd.get(next)!;
          if (!stubOwners.includes(edge.source.portId) && !stubOwners.includes(edge.target.portId)) step += options.touchPenalty;
        }
        const nextCost = cost + step;
        const nextState = next * 4 + nd;
        if (nextCost < g[nextState]!) {
          g[nextState] = nextCost;
          parent[nextState] = state;
          const h = Math.abs(gx - xs[ni]!) + Math.abs(gy - ys[nj]!) + bendsLeft(nj, nd) * options.bendPenalty;
          heap.push(nextState, nextCost + h, nextCost);
        }
      }
    }
    return undefined;
  }

  private segmentKey(i: number, j: number, dir: number): number {
    switch (dir) {
      case RIGHT:
        return this.node(i, j);
      case LEFT:
        return this.node(i - 1, j);
      case DOWN:
        return this.nx * this.ny + this.node(i, j);
      default:
        return this.nx * this.ny + this.node(i, j - 1);
    }
  }

  /** Parallel segment keys closer than minSeparation to the given one. */
  private nearSegmentKeys(segment: number): number[] {
    const nodes = this.nx * this.ny;
    if (segment < nodes) {
      const i = segment % this.nx;
      return this.nearY[(segment - i) / this.nx]!.map((nj) => nj * this.nx + i);
    }
    const node = segment - nodes;
    const i = node % this.nx;
    return this.nearX[i]!.map((ni) => nodes + node - i + ni);
  }

  /** Does an unrelated edge run parallel to the segment, closer than minSeparation? */
  private nearUnrelatedSegment(edge: number, segment: number): boolean {
    const nodes = this.nx * this.ny;
    const vertical = segment >= nodes;
    const node = vertical ? segment - nodes : segment;
    const i = node % this.nx;
    const j = (node - i) / this.nx;
    if (vertical) {
      for (const ni of this.nearX[i]!) if (this.unrelatedOnSegment(edge, nodes + j * this.nx + ni)) return true;
    } else {
      for (const nj of this.nearY[j]!) if (this.unrelatedOnSegment(edge, nj * this.nx + i)) return true;
    }
    return false;
  }

  /** Does an unrelated edge pass closer than minSeparation to a bend at the node, along its grid row or column? */
  private nearUnrelatedNode(edge: number, node: number): boolean {
    const i = node % this.nx;
    const j = (node - i) / this.nx;
    for (const ni of this.nearX[i]!) if (this.unrelatedAtNode(edge, j * this.nx + ni)) return true;
    for (const nj of this.nearY[j]!) if (this.unrelatedAtNode(edge, nj * this.nx + i)) return true;
    return false;
  }

  private unrelatedOnSegment(edge: number, segment: number): boolean {
    if (!this.segmentCount[segment]) return false;
    for (const other of this.segmentUse.get(segment)!) if (!this.compatible(edge, other)) return true;
    return false;
  }

  private unrelatedAtNode(edge: number, node: number): boolean {
    if (!this.nodeCount[node]) return false;
    for (const [other] of this.nodeUse.get(node)!) if (!this.compatible(edge, other)) return true;
    return false;
  }

  private segmentCost(edge: number, segment: number, length: number): number {
    const users = this.segmentUse.get(segment);
    if (!users) return length;
    for (const other of users) if (!this.compatible(edge, other)) return length + this.options.overlapPenalty;
    return length * this.options.shareFactor;
  }

  private bendCost(edge: number, node: number): number {
    const users = this.nodeUse.get(node);
    if (!users) return 0;
    for (const [other] of users) if (!this.compatible(edge, other)) return this.options.touchPenalty;
    return 0;
  }

  /** Passing straight through an unrelated perpendicular line is a crossing; anything else touches it. */
  private arrivalCost(edge: number, node: number, dir: number): number {
    const users = this.nodeUse.get(node);
    if (!users) return 0;
    const perpendicular = isHorizontal(dir) ? (1 << UP) | (1 << DOWN) : (1 << LEFT) | (1 << RIGHT);
    // A bundle of compatible edges crossing here is one visual crossing, so it is charged once.
    let crossing = false;
    let cost = 0;
    for (const [other, mask] of users) {
      if (this.compatible(edge, other)) continue;
      if (mask === perpendicular) crossing = true;
      else cost += this.options.touchPenalty;
    }
    return crossing ? cost + this.options.crossingPenalty : cost;
  }

  private occupy(edge: number, path: number[]): void {
    this.paths.set(edge, path);
    const masks = new Map<number, number>();
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1]!;
      const b = path[k]!;
      const dir = directionBetween(a, b, this.nx);
      const key = this.segmentKey(a % this.nx, Math.floor(a / this.nx), dir);
      const users = this.segmentUse.get(key) ?? [];
      if (!users.includes(edge)) {
        users.push(edge);
        this.segmentCount[key]!++;
      }
      this.segmentUse.set(key, users);
      masks.set(a, (masks.get(a) ?? 0) | (1 << dir));
      masks.set(b, (masks.get(b) ?? 0) | (1 << opposite(dir)));
    }
    for (const [node, mask] of masks) {
      const users = this.nodeUse.get(node) ?? [];
      users.push([edge, mask]);
      this.nodeCount[node]!++;
      this.nodeUse.set(node, users);
    }
  }

  private release(edge: number): void {
    const path = this.paths.get(edge);
    if (!path) return;
    this.paths.delete(edge);
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1]!;
      const key = this.segmentKey(a % this.nx, Math.floor(a / this.nx), directionBetween(a, path[k]!, this.nx));
      const users = this.segmentUse.get(key)?.filter((e) => e !== edge) ?? [];
      this.segmentCount[key] = users.length;
      if (users.length > 0) this.segmentUse.set(key, users);
      else this.segmentUse.delete(key);
    }
    for (const node of new Set(path)) {
      const users = this.nodeUse.get(node)?.filter(([e]) => e !== edge) ?? [];
      this.nodeCount[node] = users.length;
      if (users.length > 0) this.nodeUse.set(node, users);
      else this.nodeUse.delete(node);
    }
  }

  /**
   * Does the edge share a segment with, touch (other than a clean crossing), or
   * run or bend closer than minSeparation to an unrelated edge?
   */
  private hasConflict(edge: number): boolean {
    const path = this.paths.get(edge)!;
    const perpendicular = [(1 << UP) | (1 << DOWN), (1 << LEFT) | (1 << RIGHT)];
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1]!;
      const key = this.segmentKey(a % this.nx, Math.floor(a / this.nx), directionBetween(a, path[k]!, this.nx));
      if (this.segmentUse.get(key)!.some((other) => !this.compatible(edge, other))) return true;
      if (this.nearUnrelatedSegment(edge, key)) return true;
    }
    for (const node of path) {
      const users = this.nodeUse.get(node)!;
      const mine = users.find(([e]) => e === edge)![1];
      if (isBend(mine) && this.nearUnrelatedNode(edge, node)) return true;
      for (const [other, mask] of users) {
        if (this.compatible(edge, other)) continue;
        const cleanCrossing = perpendicular.includes(mine) && perpendicular.includes(mask) && mine !== mask;
        if (!cleanCrossing) return true;
      }
    }
    return false;
  }

  private toPoints(path: number[]): Point[] {
    const points: Point[] = [];
    for (let k = 0; k < path.length; k++) {
      const node = path[k]!;
      const prev = path[k - 1];
      const next = path[k + 1];
      if (prev !== undefined && next !== undefined && directionBetween(prev, node, this.nx) === directionBetween(node, next, this.nx)) {
        continue;
      }
      points.push({ x: this.xs[node % this.nx]!, y: this.ys[Math.floor(node / this.nx)]! });
    }
    return points;
  }

  /** Nodes where two compatible edges share at least one side but not all of them. */
  private junctions(net: number[]): Junction[] {
    const points: Junction[] = [];
    const nodes = [...this.nodeUse.keys()].sort((a, b) => a - b);
    for (const node of nodes) {
      const users = this.nodeUse.get(node)!;
      let junction: number | undefined;
      for (let a = 0; a < users.length && junction === undefined; a++) {
        for (let b = a + 1; b < users.length && junction === undefined; b++) {
          const [ea, ma] = users[a]!;
          const [eb, mb] = users[b]!;
          if ((ma & mb) !== 0 && ma !== mb && this.compatible(ea, eb)) junction = ea;
        }
      }
      if (junction !== undefined) {
        points.push({ x: this.xs[node % this.nx]!, y: this.ys[Math.floor(node / this.nx)]!, net: net[junction]! });
      }
    }
    return points;
  }

  private channelUsage(routes: RoutedEdge[]): RoutingResult["channelUsage"] {
    const vertical = this.input.verticalChannels.map((c) => ({ c, lanes: new Set<number>(), conflicts: 0 }));
    const horizontal = this.input.horizontalChannels.map((c) => ({ c, lanes: new Set<number>(), conflicts: 0 }));
    const inside = (c: Interval, v: number) => v > c.start && v < c.end;

    for (const route of routes) {
      for (let k = 1; k < route.points.length; k++) {
        const a = route.points[k - 1]!;
        const b = route.points[k]!;
        if (a.x === b.x) vertical.find((u) => inside(u.c, a.x))?.lanes.add(a.x);
        else horizontal.find((u) => inside(u.c, a.y))?.lanes.add(a.y);
      }
    }
    const nodeCount = this.nx * this.ny;
    for (const [key, users] of this.segmentUse) {
      if (!users.some((a, i) => users.some((b, k) => k > i && !this.compatible(a, b)))) continue;
      const verticalSegment = key >= nodeCount;
      const node = verticalSegment ? key - nodeCount : key;
      const x = this.xs[node % this.nx]!;
      const y = this.ys[Math.floor(node / this.nx)]!;
      const usage = verticalSegment ? vertical.find((u) => inside(u.c, x)) : horizontal.find((u) => inside(u.c, y));
      if (usage) usage.conflicts++;
    }
    const summarize = (u: { c: Interval; lanes: Set<number>; conflicts: number }): ChannelUsage => ({
      lanes: u.lanes.size,
      capacity: this.lanes(u.c).length,
      conflicts: u.conflicts,
    });
    return { vertical: vertical.map(summarize), horizontal: horizontal.map(summarize) };
  }
}

/** Inclusive grid index ranges [i0, i1, j0, j1]. */
type GridWindow = [number, number, number, number];

interface RouteScore {
  /** Overlapping segments and touching nodes of unrelated edges. */
  conflicts: number;
  /** Unrelated lines running or bending closer than minSeparation. */
  near: number;
  crossings: number;
  /** Total drawn length plus bend penalties. */
  cost: number;
}

function compareScores(a: RouteScore, b: RouteScore): number {
  return a.conflicts - b.conflicts || a.near - b.near || a.crossings - b.crossings || a.cost - b.cost;
}

/** A side mask with two perpendicular sides: the line turns at this node. */
function isBend(mask: number): boolean {
  return popcount(mask) === 2 && mask !== ((1 << LEFT) | (1 << RIGHT)) && mask !== ((1 << UP) | (1 << DOWN));
}

/** For each sorted coordinate, the indexes of the others closer than `distance`. */
function neighbours(sorted: number[], distance: number): number[][] {
  return sorted.map((v, k) => {
    const result: number[] = [];
    for (let m = k - 1; m >= 0 && v - sorted[m]! < distance; m--) result.push(m);
    for (let m = k + 1; m < sorted.length && sorted[m]! - v < distance; m++) result.push(m);
    return result;
  });
}

function popcount(mask: number): number {
  let n = 0;
  for (let m = mask; m; m &= m - 1) n++;
  return n;
}

function directionBetween(a: number, b: number, nx: number): number {
  if (b === a + nx) return DOWN;
  if (b === a - nx) return UP;
  return b > a ? RIGHT : LEFT;
}

/** Index of the first element >= value. */
function lowerBound(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index of the first element > value. */
function upperBound(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Simple three-segment path used only if no obstacle-free path exists. */
function fallbackRoute(source: PortGeometry, target: PortGeometry, stub: number): Point[] {
  const sx = source.point.x + (source.side === "right" ? stub : -stub);
  const tx = target.point.x + (target.side === "right" ? stub : -stub);
  const midX = Math.round((sx + tx) / 2);
  return [
    source.point,
    { x: sx, y: source.point.y },
    { x: midX, y: source.point.y },
    { x: midX, y: target.point.y },
    { x: tx, y: target.point.y },
    target.point,
  ];
}

/** Binary min-heap of states ordered by (f, -g, insertion order) for deterministic tie-breaking. */
class StateHeap {
  private states = new Int32Array(1024);
  private f = new Float64Array(1024);
  private g = new Float64Array(1024);
  private seq = new Int32Array(1024);
  private length = 0;
  private counter = 0;
  /** g of the state returned by the last pop(). */
  lastG = 0;

  get size(): number {
    return this.length;
  }

  push(state: number, f: number, g: number): void {
    if (this.length === this.states.length) this.grow();
    const seq = this.counter++;
    let i = this.length++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!precedes(f, g, seq, this.f[p]!, this.g[p]!, this.seq[p]!)) break;
      this.move(p, i);
      i = p;
    }
    this.set(i, state, f, g, seq);
  }

  pop(): number {
    const top = this.states[0]!;
    this.lastG = this.g[0]!;
    const last = --this.length;
    if (last === 0) return top;
    const state = this.states[last]!;
    const f = this.f[last]!;
    const g = this.g[last]!;
    const seq = this.seq[last]!;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= last) break;
      const r = l + 1;
      const m = r < last && precedes(this.f[r]!, this.g[r]!, this.seq[r]!, this.f[l]!, this.g[l]!, this.seq[l]!) ? r : l;
      if (!precedes(this.f[m]!, this.g[m]!, this.seq[m]!, f, g, seq)) break;
      this.move(m, i);
      i = m;
    }
    this.set(i, state, f, g, seq);
    return top;
  }

  private move(from: number, to: number): void {
    this.set(to, this.states[from]!, this.f[from]!, this.g[from]!, this.seq[from]!);
  }

  private set(i: number, state: number, f: number, g: number, seq: number): void {
    this.states[i] = state;
    this.f[i] = f;
    this.g[i] = g;
    this.seq[i] = seq;
  }

  private grow(): void {
    const n = this.states.length * 2;
    const states = new Int32Array(n);
    const f = new Float64Array(n);
    const g = new Float64Array(n);
    const seq = new Int32Array(n);
    states.set(this.states);
    f.set(this.f);
    g.set(this.g);
    seq.set(this.seq);
    this.states = states;
    this.f = f;
    this.g = g;
    this.seq = seq;
  }
}

/** Heap order: lower f first, then higher g (deeper), then earlier insertion. */
function precedes(fa: number, ga: number, sa: number, fb: number, gb: number, sb: number): boolean {
  return fa < fb || (fa === fb && (ga > gb || (ga === gb && sa < sb)));
}
