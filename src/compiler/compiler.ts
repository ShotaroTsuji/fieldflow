import {
  formatFieldRef,
  type DiagramSpec,
  type GroupColumn,
  type Message,
  type Program,
  type Specification,
} from "../domain/model.js";
import {
  portId,
  type Cell,
  type Column,
  type Diagram,
  type Edge,
  type Port,
  type Row,
  type Table,
} from "../diagram/model.js";
import { Resolver } from "../validation/resolver.js";

export const DEFAULT_COLUMN_GAP = 120;
export const DEFAULT_ROW_GAP = 80;

/** Default widths of the built-in columns, overridable via `layout.column_widths`. */
export const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  group: 100,
  field_id: 150,
  field_name: 120,
  type: 72,
  length: 48,
  required: 48,
  description: 200,
  operation_id: 140,
  operation_name: 120,
  operation_description: 200,
  logic: 180,
};

export interface GroupColumnSource {
  column: string;
  id: string;
  name?: string;
  members: string[];
}

/**
 * Compile one diagram of a *validated* specification into the drawing model.
 */
export function compileDiagram(spec: Specification, diagramId: string): Diagram {
  const diagramSpec = spec.diagrams.find((d) => d.id === diagramId);
  if (!diagramSpec) throw new Error(`unknown diagram "${diagramId}"`);
  const resolver = new Resolver(spec);
  const width = (columnId: string, fallbackKey = columnId) =>
    diagramSpec.layout.columnWidths[columnId] ?? DEFAULT_COLUMN_WIDTHS[fallbackKey] ?? 120;

  const tables: Table[] = [];
  const edges: Edge[] = [];

  for (const placement of diagramSpec.placements) {
    const target = resolver.tableTarget(placement.ref);
    if (!target) throw new Error(`unknown placement "${placement.ref}"`);
    if (target.kind === "message") {
      tables.push(compileMessageTable(target.message, resolver, width));
    } else {
      tables.push(compileProgramTable(target.program, width));
      edges.push(...compileProgramEdges(target.program));
    }
  }

  const diagram: Diagram = {
    id: diagramSpec.id,
    title: diagramSpec.name ?? diagramSpec.id,
    tables,
    edges,
    placements: diagramSpec.placements.map((p) => ({ tableId: p.ref, row: p.row, column: p.column })),
    layout: layoutOptions(diagramSpec),
  };
  if (diagramSpec.description) diagram.description = diagramSpec.description;
  return diagram;
}

function layoutOptions(spec: DiagramSpec): Diagram["layout"] {
  return {
    columnGap: spec.layout.columnGap ?? DEFAULT_COLUMN_GAP,
    rowGap: spec.layout.rowGap ?? DEFAULT_ROW_GAP,
  };
}

type WidthOf = (columnId: string, fallbackKey?: string) => number;

function compileMessageTable(message: Message, resolver: Resolver, width: WidthOf): Table {
  const type = resolver.messageTypeOf(message);
  if (!type) throw new Error(`message "${message.id}" has unknown type "${message.type}"`);

  const groupColumns = orderedGroupColumns(
    type.groupColumns,
    type.groups.map((g) => ({ column: g.column, id: g.id, name: g.name, members: g.fields })),
  );
  const dataColumns: Column[] = [
    { id: "field_id", title: "Field ID", width: width("field_id"), role: "data" },
    { id: "field_name", title: "Field name", width: width("field_name"), role: "data" },
    { id: "type", title: "Type", width: width("type"), role: "data" },
    { id: "length", title: "Length", width: width("length"), role: "data" },
    { id: "required", title: "Required", width: width("required"), role: "data" },
    { id: "description", title: "Description", width: width("description"), role: "data" },
  ];

  const memberIds = type.fields.map((f) => f.id);
  const groupCells = groupColumnCells(groupColumns, memberIds);
  const rows: Row[] = type.fields.map((field, i) => ({
    id: field.id,
    cells: [
      ...groupCells.flatMap((cells) => cells[i] ?? []),
      { columnId: "field_id", text: field.id, code: true },
      { columnId: "field_name", text: field.name ?? "" },
      { columnId: "type", text: field.type ?? "", code: true },
      { columnId: "length", text: field.length ?? "" },
      { columnId: "required", text: field.required === undefined ? "" : field.required ? "Yes" : "No" },
      { columnId: "description", text: field.description ?? "" },
    ],
  }));

  const typeLabel = type.name && type.name !== type.id ? `${type.name} (${type.id})` : type.id;
  return {
    id: message.id,
    title: message.name ?? message.id,
    subtitle: `${message.id} : ${typeLabel}`,
    kind: "message",
    columns: [...groupColumns.map((g) => groupColumn(g, width)), ...dataColumns],
    rows,
    ports: bothSidePorts(message.id, rows),
  };
}

function compileProgramTable(program: Program, width: WidthOf): Table {
  const groupColumns = orderedGroupColumns(
    program.groupColumns,
    program.groups.map((g) => ({ column: g.column, id: g.id, name: g.name, members: g.operations })),
  );
  const dataColumns: Column[] = [
    { id: "operation_id", title: "Operation ID", width: width("operation_id"), role: "data" },
    { id: "operation_name", title: "Operation", width: width("operation_name"), role: "data" },
    { id: "operation_description", title: "Description", width: width("operation_description"), role: "data" },
    { id: "logic", title: "Condition / expression", width: width("logic"), role: "data" },
  ];

  const memberIds = program.operations.map((o) => o.id);
  const groupCells = groupColumnCells(groupColumns, memberIds);
  const rows: Row[] = program.operations.map((op, i) => {
    const logic = [
      op.condition ? `if: ${op.condition}` : undefined,
      op.expression ? `= ${op.expression}` : undefined,
    ].filter((s) => s !== undefined);
    return {
      id: op.id,
      cells: [
        ...groupCells.flatMap((cells) => cells[i] ?? []),
        { columnId: "operation_id", text: op.id, code: true },
        { columnId: "operation_name", text: op.name ?? "" },
        { columnId: "operation_description", text: op.description ?? "" },
        { columnId: "logic", text: logic.join("\n"), code: logic.length > 0 },
      ],
    };
  });

  return {
    id: program.id,
    title: program.name ?? program.id,
    subtitle: program.id,
    kind: "program",
    columns: [...groupColumns.map((g) => groupColumn(g, width)), ...dataColumns],
    rows,
    ports: bothSidePorts(program.id, rows),
  };
}

/** One edge per input (field -> operation) and per output (operation -> field). */
function compileProgramEdges(program: Program): Edge[] {
  const edges: Edge[] = [];
  for (const op of program.operations) {
    for (const input of op.inputs) {
      edges.push({
        id: `${program.id}.${op.id}<-${formatFieldRef(input)}`,
        source: portId(input.message, input.field, "right"),
        target: portId(program.id, op.id, "left"),
        kind: "input",
      });
    }
    for (const output of op.outputs) {
      edges.push({
        id: `${program.id}.${op.id}->${formatFieldRef(output)}`,
        source: portId(program.id, op.id, "right"),
        target: portId(output.message, output.field, "left"),
        kind: "output",
      });
    }
  }
  return edges;
}

function bothSidePorts(tableId: string, rows: Row[]): Port[] {
  return rows.flatMap((row) => [
    { id: portId(tableId, row.id, "left"), rowId: row.id, side: "left" as const },
    { id: portId(tableId, row.id, "right"), rowId: row.id, side: "right" as const },
  ]);
}

export interface ResolvedGroupColumn {
  id: string;
  title: string;
  groups: GroupColumnSource[];
}

/** Declared group columns first (in declaration order), then any others in order of first use. */
export function orderedGroupColumns(declared: GroupColumn[], groups: GroupColumnSource[]): ResolvedGroupColumn[] {
  const columns = new Map<string, ResolvedGroupColumn>();
  for (const c of declared) columns.set(c.id, { id: c.id, title: c.name ?? c.id, groups: [] });
  for (const g of groups) {
    if (!columns.has(g.column)) columns.set(g.column, { id: g.column, title: g.column, groups: [] });
    columns.get(g.column)!.groups.push(g);
  }
  return [...columns.values()];
}

function groupColumn(column: ResolvedGroupColumn, width: WidthOf): Column {
  return { id: `group:${column.id}`, title: column.title, width: width(column.id, "group"), role: "group" };
}

/**
 * For each group column, compute the cell that starts at each row index
 * (undefined where the row is covered by a merged cell above).
 * Rows that belong to no group get an empty single-row cell.
 */
export function groupColumnCells(columns: ResolvedGroupColumn[], memberIds: string[]): Array<Array<Cell | undefined>> {
  const position = new Map(memberIds.map((id, i) => [id, i]));
  return columns.map((column) => {
    const cells: Array<Cell | undefined> = memberIds.map(() => ({ columnId: `group:${column.id}`, text: "" }));
    for (const group of column.groups) {
      const indexes = group.members.map((m) => position.get(m)).filter((i) => i !== undefined);
      if (indexes.length === 0) continue;
      const first = Math.min(...indexes);
      const span = Math.max(...indexes) - first + 1;
      cells[first] = { columnId: `group:${column.id}`, text: group.name ?? group.id, rowSpan: span };
      for (let i = first + 1; i < first + span; i++) cells[i] = undefined;
    }
    return cells;
  });
}
