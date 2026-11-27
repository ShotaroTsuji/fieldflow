/**
 * Drawing model: generic tables, rows, ports and edges.
 *
 * Messages and programs both become Tables; fields and operations both become
 * Rows. Nothing here refers back to domain concepts, so the layout engine,
 * router and renderer stay domain-agnostic.
 */

export interface Diagram {
  id: string;
  title: string;
  description?: string;
  tables: Table[];
  edges: Edge[];
  placements: Placement[];
  layout: DiagramLayoutOptions;
}

export interface DiagramLayoutOptions {
  columnGap: number;
  rowGap: number;
}

export type TableKind = "message" | "program";

export interface Table {
  id: string;
  title: string;
  /** Secondary caption, e.g. `received : incoming_request`. */
  subtitle?: string;
  kind: TableKind;
  columns: Column[];
  rows: Row[];
  ports: Port[];
}

export interface Column {
  id: string;
  title: string;
  width: number;
  /** Group columns are merged vertically and styled differently. */
  role?: "group" | "data";
}

export interface Row {
  id: string;
  /**
   * Cells that *start* in this row, in column order. A cell with rowSpan > 1
   * covers the same column in the following rows, which then omit that cell.
   */
  cells: Cell[];
}

export interface Cell {
  columnId: string;
  text: string;
  rowSpan?: number;
  colSpan?: number;
  /** Text is rendered as monospace code. */
  code?: boolean;
}

export type Side = "left" | "right";

export interface Port {
  id: string;
  rowId: string;
  side: Side;
}

export type EdgeKind = "input" | "output";

export interface Edge {
  id: string;
  /** Port id of the default source side (right side of the source row). */
  source: string;
  /** Port id of the default target side (left side of the target row). */
  target: string;
  label?: string;
  kind?: EdgeKind;
}

export interface Placement {
  tableId: string;
  row: number;
  column: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoutedEdge {
  edgeId: string;
  kind?: EdgeKind;
  points: Point[];
  /**
   * Edges linked by shared source or target ports, directly or through other
   * edges, are drawn as one tree and share a net id.
   */
  net: number;
}

/** A point where edges of one net split or merge. */
export interface Junction extends Point {
  net: number;
}

export function portId(tableId: string, rowId: string, side: Side): string {
  return `${tableId}/${rowId}/${side === "left" ? "L" : "R"}`;
}
