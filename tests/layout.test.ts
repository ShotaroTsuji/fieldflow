import { describe, expect, it } from "vitest";
import { compileDiagram } from "../src/compiler/compiler.js";
import type { Diagram, Table } from "../src/diagram/model.js";
import { charWidthEm, countLines, DEFAULT_METRICS, measureTable, rowHeightForLines } from "../src/layout/geometry.js";
import { layoutGrid } from "../src/layout/grid.js";
import { exampleSpec } from "./helpers.js";

const m = DEFAULT_METRICS;
const ROW = rowHeightForLines(1, m);

function table(id: string, rows: number, width = 100): Table {
  return {
    id,
    title: id,
    kind: "message",
    columns: [{ id: "c", title: "c", width }],
    rows: Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, cells: [{ columnId: "c", text: "x" }] })),
    ports: Array.from({ length: rows }, (_, i) => [
      { id: `${id}/r${i}/L`, rowId: `r${i}`, side: "left" as const },
      { id: `${id}/r${i}/R`, rowId: `r${i}`, side: "right" as const },
    ]).flat(),
  };
}

function gridDiagram(): Diagram {
  return {
    id: "g",
    title: "g",
    tables: [table("a", 2, 100), table("b", 5, 300), table("c", 1, 200)],
    edges: [],
    placements: [
      { tableId: "a", row: 0, column: 0 },
      { tableId: "b", row: 0, column: 1 },
      { tableId: "c", row: 1, column: 0 },
    ],
    layout: { columnGap: 100, rowGap: 60 },
  };
}

describe("text measurement", () => {
  it("wraps latin text at spaces and CJK text anywhere", () => {
    expect(countLines("short", 100, 12)).toBe(1);
    expect(countLines("", 100, 12)).toBe(1);
    expect(countLines("one two three four five six seven", 60, 12)).toBeGreaterThan(2);
    expect(countLines("あいうえおかきくけこ", 60, 12)).toBe(2); // 5 full-width chars per 60px line
    expect(countLines("line1\nline2", 200, 12)).toBe(2);
    expect(countLines("a_very_long_identifier_without_spaces", 60, 12, true)).toBeGreaterThan(3);
  });

  it("keeps closing punctuation off the start of a line (kinsoku)", () => {
    // 5 full-width characters per line. Without kinsoku "。" would start line 2 and
    // everything would fit in 2 lines; the browser moves "お" down with it instead.
    expect(countLines("あいうえお。かきくけ", 60, 12)).toBe(3);
    expect(countLines("あいうえ「お」", 60, 12)).toBe(2);
  });

  it("counts symbols drawn full width and wide Latin capitals", () => {
    expect(countLines("①②③④⑤⑥", 60, 12)).toBe(2);
    expect(countLines("※→♪×", 36, 12)).toBe(2);
    expect(charWidthEm("W")).toBeGreaterThan(1);
    expect(charWidthEm("W", false, true)).toBeGreaterThan(charWidthEm("W"));
    expect(charWidthEm("i")).toBeLessThan(0.3);
    expect(charWidthEm("W", true)).toBe(charWidthEm("i", true));
  });

  it("grows rows for wrapped text and caps them at maxLines", () => {
    const t = table("t", 2, 100);
    t.rows[1]!.cells[0]!.text = "あ".repeat(14); // ~7 per line at 87px of content
    t.rows[0]!.cells[0]!.text = "あ".repeat(500);
    const size = measureTable(t, m);
    expect(size.rowHeights[1]).toBe(rowHeightForLines(2, m));
    expect(size.rowHeights[0]).toBe(rowHeightForLines(m.maxLines, m));
  });

  it("grows the last spanned row when a merged cell needs more room", () => {
    const t = table("t", 2, 100);
    t.columns.unshift({ id: "g", title: "g", width: 40, role: "group" });
    t.rows[0]!.cells.unshift({ columnId: "g", text: "あ".repeat(12), rowSpan: 2 });
    const size = measureTable(t, m);
    const needed = rowHeightForLines(Math.ceil(12 / 2), m); // 2 chars per line in 27px
    expect(size.rowHeights[0]).toBe(ROW);
    expect(size.rowHeights[0]! + size.rowHeights[1]!).toBe(needed);
  });
});

describe("grid layout", () => {
  it("sizes grid columns/rows by their largest table and computes absolute positions", () => {
    const layout = layoutGrid(gridDiagram(), { margin: 40 });
    const rect = (id: string) => layout.tables.find((t) => t.tableId === id)!.rect;
    const header = m.border + m.titleHeight + m.headerHeight;

    expect(rect("a")).toEqual({ x: 40, y: 40, width: 102, height: header + 2 * ROW });
    // Column 0 is as wide as its widest table (c: 202), column 1 starts after the gap.
    expect(layout.columns).toEqual([
      { start: 40, end: 242 },
      { start: 342, end: 644 },
    ]);
    expect(rect("b")).toEqual({ x: 342, y: 40, width: 302, height: header + 5 * ROW });
    // Row 0 is as tall as its tallest table (b), row 1 starts after the gap.
    expect(rect("c")).toEqual({ x: 40, y: 40 + header + 5 * ROW + 60, width: 202, height: header + ROW });
    expect(layout.width).toBe(644 + 40);
    expect(layout.height).toBe(rect("c").y + rect("c").height + 40);
    expect(layout.verticalChannels).toEqual([
      { start: 0, end: 40 },
      { start: 242, end: 342 },
      { start: 644, end: 684 },
    ]);
  });

  it("computes row and port coordinates on the table edges", () => {
    const layout = layoutGrid(gridDiagram(), { margin: 40 });
    const b = layout.tables.find((t) => t.tableId === "b")!;
    const bodyTop = 40 + m.border + m.titleHeight + m.headerHeight;
    expect(b.rows.map((r) => r.y)).toEqual([0, 1, 2, 3, 4].map((i) => bodyTop + i * ROW));
    const center = Math.floor((ROW - m.border) / 2);
    expect(layout.ports.get("b/r2/L")!.point).toEqual({ x: 342, y: bodyTop + 2 * ROW + center });
    expect(layout.ports.get("b/r2/R")!.point).toEqual({ x: 644, y: bodyTop + 2 * ROW + center });
  });

  it("keeps port positions independent of merged cells", () => {
    const diagram = compileDiagram(exampleSpec(), "book_order_flow");
    const layout = layoutGrid(diagram);
    const request = layout.tables.find((t) => t.tableId === "web_order")!;
    for (const row of request.rows) {
      const port = layout.ports.get(`web_order/${row.rowId}/R`)!;
      expect(port.point.y).toBeGreaterThan(row.y);
      expect(port.point.y).toBeLessThan(row.y + row.height);
    }
  });

  it("applies extra gaps per channel", () => {
    const base = layoutGrid(gridDiagram(), { margin: 40 });
    const wider = layoutGrid(gridDiagram(), { margin: 40, extraColumnGaps: [0, 50], extraRowGaps: [0, 20] });
    expect(wider.columns[1]!.start - base.columns[1]!.start).toBe(50);
    expect(wider.rows[1]!.start - base.rows[1]!.start).toBe(20);
  });
});
