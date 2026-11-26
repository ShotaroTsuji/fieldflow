import { portId, type Diagram, type Table } from "../diagram/model.js";
import {
  DEFAULT_METRICS,
  measureTable,
  type PortGeometry,
  type TableGeometry,
  type TableMetrics,
} from "./geometry.js";

export interface Interval {
  start: number;
  end: number;
}

export interface GridLayout {
  width: number;
  height: number;
  metrics: TableMetrics;
  tables: TableGeometry[];
  ports: Map<string, PortGeometry>;
  columns: Interval[];
  rows: Interval[];
  /**
   * Free space usable for routing. verticalChannels[i] is the x-interval left of
   * grid column i (the last one is the right margin); horizontalChannels[j] is
   * the y-interval above grid row j (the last one is the bottom margin).
   */
  verticalChannels: Interval[];
  horizontalChannels: Interval[];
}

export interface GridLayoutOptions {
  metrics?: TableMetrics;
  /** Space around the whole diagram. */
  margin?: number;
  /** Extra width per vertical channel (index as in GridLayout.verticalChannels). */
  extraColumnGaps?: number[];
  /** Extra height per horizontal channel. */
  extraRowGaps?: number[];
}

export const DEFAULT_MARGIN = 48;

/**
 * Place tables on the user-specified grid. Each grid column is as wide as its
 * widest table and each grid row as tall as its tallest table; tables are
 * aligned to the top-left of their cell.
 */
export function layoutGrid(diagram: Diagram, options: GridLayoutOptions = {}): GridLayout {
  const metrics = options.metrics ?? DEFAULT_METRICS;
  const margin = options.margin ?? DEFAULT_MARGIN;
  const tablesById = new Map(diagram.tables.map((t) => [t.id, t]));
  const sizes = new Map(diagram.tables.map((t) => [t.id, measureTable(t, metrics)]));

  const columnCount = Math.max(0, ...diagram.placements.map((p) => p.column + 1));
  const rowCount = Math.max(0, ...diagram.placements.map((p) => p.row + 1));
  const columnWidths = new Array<number>(columnCount).fill(0);
  const rowHeights = new Array<number>(rowCount).fill(0);
  for (const p of diagram.placements) {
    const size = sizes.get(p.tableId);
    if (!size) continue;
    columnWidths[p.column] = Math.max(columnWidths[p.column]!, size.width);
    rowHeights[p.row] = Math.max(rowHeights[p.row]!, size.height);
  }

  const extraX = (i: number) => options.extraColumnGaps?.[i] ?? 0;
  const extraY = (i: number) => options.extraRowGaps?.[i] ?? 0;
  const columns = stack(columnWidths, margin, diagram.layout.columnGap, extraX);
  const rows = stack(rowHeights, margin, diagram.layout.rowGap, extraY);
  const width = (columns.at(-1)?.end ?? 0) + margin + extraX(columnCount);
  const height = (rows.at(-1)?.end ?? 0) + margin + extraY(rowCount);

  const tables: TableGeometry[] = [];
  const ports = new Map<string, PortGeometry>();
  for (const p of diagram.placements) {
    const table = tablesById.get(p.tableId);
    const size = sizes.get(p.tableId);
    if (!table || !size) continue;
    const x = columns[p.column]!.start;
    const y = rows[p.row]!.start;
    let rowY = y + size.bodyOffset;
    const rowGeometries = table.rows.map((row, i) => {
      const geometry = { rowId: row.id, y: rowY, height: size.rowHeights[i]! };
      rowY += geometry.height;
      return geometry;
    });
    const geometry: TableGeometry = {
      tableId: table.id,
      rect: { x, y, width: size.width, height: size.height },
      rows: rowGeometries,
    };
    tables.push(geometry);
    for (const port of portsOf(table, geometry, metrics)) ports.set(port.portId, port);
  }

  return {
    width,
    height,
    metrics,
    tables,
    ports,
    columns,
    rows,
    verticalChannels: channels(columns, width),
    horizontalChannels: channels(rows, height),
  };
}

function stack(sizes: number[], margin: number, gap: number, extra: (i: number) => number): Interval[] {
  const intervals: Interval[] = [];
  let position = margin + extra(0);
  sizes.forEach((size, i) => {
    if (i > 0) position += gap + extra(i);
    intervals.push({ start: position, end: position + size });
    position += size;
  });
  return intervals;
}

function channels(cells: Interval[], total: number): Interval[] {
  const result: Interval[] = [];
  let previousEnd = 0;
  for (const cell of cells) {
    result.push({ start: previousEnd, end: cell.start });
    previousEnd = cell.end;
  }
  result.push({ start: previousEnd, end: total });
  return result;
}

/** Ports sit on the table's outer left/right edge at the vertical centre of their row. */
function portsOf(table: Table, geometry: TableGeometry, m: TableMetrics): PortGeometry[] {
  const rows = new Map(geometry.rows.map((r) => [r.rowId, r]));
  return table.ports.flatMap((port) => {
    const row = rows.get(port.rowId);
    if (!row) return [];
    const x = port.side === "left" ? geometry.rect.x : geometry.rect.x + geometry.rect.width;
    // Centre of the row's content box (the bottom border is not part of it).
    const y = row.y + Math.floor((row.height - m.border) / 2);
    return [{ portId: portId(table.id, row.rowId, port.side), tableId: table.id, rowId: row.rowId, side: port.side, point: { x, y } }];
  });
}
