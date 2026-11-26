import type { Cell, Table } from "../diagram/model.js";
import type { TableGeometry, TableMetrics } from "../layout/geometry.js";
import { escapeHtml, htmlId } from "./escape.js";

const KIND_LABEL: Record<Table["kind"], string> = { message: "MESSAGE", program: "PROGRAM" };

/**
 * Render one table at its computed position. Every cell's content box gets an
 * explicit pixel height derived from the layout, so the browser's table
 * algorithm cannot move rows away from the ports computed at build time.
 */
export function renderTable(table: Table, geometry: TableGeometry, m: TableMetrics): string {
  const { rect } = geometry;
  const heights = geometry.rows.map((r) => r.height);
  const columns = new Map(table.columns.map((c) => [c.id, c]));

  const colgroup = table.columns.map((c) => `<col style="width:${c.width}px">`).join("");
  const header = table.columns
    .map((c) => `<th scope="col">${box(escapeHtml(c.title), m.headerHeight - m.border)}</th>`)
    .join("");

  const body = table.rows
    .map((row, i) => {
      const cells = row.cells
        .map((cell) => renderCell(cell, i, heights, columns.get(cell.columnId)?.role === "group", m))
        .join("");
      return `<tr id="${htmlId(table.id, row.id)}">${cells}</tr>`;
    })
    .join("\n");

  const subtitle = table.subtitle ? `<span class="ff-sub">${escapeHtml(table.subtitle)}</span>` : "";
  return [
    `<section class="ff-table ff-${table.kind}" id="${htmlId(table.id)}" style="left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:${rect.height}px">`,
    `<div class="ff-title"><span class="ff-name"><span class="ff-kind">${KIND_LABEL[table.kind]}</span>${escapeHtml(table.title)}</span>${subtitle}</div>`,
    `<table><colgroup>${colgroup}</colgroup>`,
    `<thead><tr>${header}</tr></thead>`,
    `<tbody>\n${body}\n</tbody></table>`,
    `</section>`,
  ].join("\n");
}

function renderCell(cell: Cell, rowIndex: number, heights: number[], group: boolean, m: TableMetrics): string {
  const span = Math.max(1, Math.min(cell.rowSpan ?? 1, heights.length - rowIndex));
  const height = heights.slice(rowIndex, rowIndex + span).reduce((a, b) => a + b, 0) - m.border;
  const classes = [group ? "ff-group" : "", span > 1 && rowIndex + span === heights.length ? "ff-span-end" : ""]
    .filter(Boolean)
    .join(" ");
  const attrs = [
    span > 1 ? ` rowspan="${span}"` : "",
    cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : "",
    classes ? ` class="${classes}"` : "",
  ].join("");
  const text = escapeHtml(cell.text);
  return `<td${attrs}>${box(cell.code ? `<span class="ff-code">${text}</span>` : text, height)}</td>`;
}

function box(content: string, height: number): string {
  return `<div class="ff-c" style="height:${height}px">${content}</div>`;
}
