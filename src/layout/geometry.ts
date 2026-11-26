import type { Point, Rectangle, Side, Table } from "../diagram/model.js";
import { ASCII_WIDTHS_BOLD, ASCII_WIDTHS_REGULAR } from "./char-widths.js";

/**
 * Fixed rendering metrics shared by the layout engine and the renderer's CSS.
 * Every row height is computed here at build time, and the renderer pins
 * each cell to exactly that height, so HTML tables and SVG lines line up
 * without measuring in a browser.
 */
export interface TableMetrics {
  fontSize: number;
  lineHeight: number;
  cellPaddingX: number;
  cellPaddingY: number;
  border: number;
  titleHeight: number;
  headerHeight: number;
  /** Upper bound of wrapped lines in a single cell; longer text is clipped. */
  maxLines: number;
}

export const DEFAULT_METRICS: TableMetrics = {
  fontSize: 12,
  lineHeight: 16,
  cellPaddingX: 6,
  cellPaddingY: 4,
  border: 1,
  titleHeight: 40,
  headerHeight: 25,
  maxLines: 8,
};

export interface RowGeometry {
  rowId: string;
  /** Absolute y of the row's top edge (including its bottom border inside `height`). */
  y: number;
  height: number;
}

export interface TableGeometry {
  tableId: string;
  rect: Rectangle;
  rows: RowGeometry[];
}

export interface PortGeometry {
  portId: string;
  tableId: string;
  rowId: string;
  side: Side;
  point: Point;
}

/** Table size and row heights before positioning (relative coordinates). */
export interface TableSize {
  width: number;
  height: number;
  /** Offset of the first body row from the table top. */
  bodyOffset: number;
  rowHeights: number[];
}

// ---------------------------------------------------------------------------
// Text measurement (deliberately conservative: overestimating only adds space)
// ---------------------------------------------------------------------------

/** Monospace advance; covers the usual monospace fonts (about 0.6 em). */
const MONOSPACE_WIDTH = 0.62;

function isWideChar(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x1f300
  );
}

/**
 * Estimated advance of one character, as a multiple of the font size.
 * Printable ASCII uses widths measured in a browser (see
 * scripts/measure-char-widths.ts). Everything else counts as full width:
 * CJK, full-width forms and the symbols Japanese fonts draw full width
 * (①, ※, →, ♪ ...); for the rest, overestimating only adds space.
 */
export function charWidthEm(ch: string, monospace = false, bold = false): number {
  const code = ch.codePointAt(0) ?? 0;
  if (isWideChar(code)) return 1.0;
  if (monospace) return code < 0x80 ? MONOSPACE_WIDTH : 1.0;
  if (code >= 0x20 && code < 0x7f) return (bold ? ASCII_WIDTHS_BOLD : ASCII_WIDTHS_REGULAR)[code - 0x20]!;
  return 1.0;
}

function textWidth(text: string, fontSize: number, monospace: boolean, bold: boolean): number {
  let width = 0;
  for (const ch of text) width += charWidthEm(ch, monospace, bold);
  return width * fontSize;
}

/**
 * Count the lines a browser needs to lay out `text` in `available` px using
 * greedy wrapping: spaces and every wide (CJK) character are break
 * opportunities, and over-long words break anywhere (overflow-wrap: anywhere).
 */
export function countLines(text: string, available: number, fontSize: number, monospace = false, bold = false): number {
  if (text === "") return 1;
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    lines += countParagraphLines(paragraph.replace(/\s+/g, " ").trim(), available, fontSize, monospace, bold);
  }
  return Math.max(1, lines);
}

// Japanese line breaking (kinsoku): these never start a line ...
const NO_LINE_START = "、。，．・：；？！ー）」』】〕〉》｝］’”ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々〻";
// ... and these never end one.
const NO_LINE_END = "（「『【〔〈《｛［‘“";
const WIDE = "\\u1100-\\u115f\\u2e80-\\ua4cf\\uac00-\\ud7a3\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uff60\\uffe0-\\uffe6\\u{1f300}-\\u{10ffff}";
/**
 * Tokens that a line break never splits: a run of narrow characters, or one
 * wide character together with the opening brackets before it and the closing
 * punctuation after it (the browser moves them to the next line together).
 */
const TOKEN = new RegExp(`[${NO_LINE_END}]*[${WIDE}][${NO_LINE_START}]*|[^\\s${WIDE}]+|\\s`, "gu");

function countParagraphLines(text: string, available: number, fontSize: number, monospace: boolean, bold: boolean): number {
  if (text === "") return 1;
  const tokens = text.match(TOKEN) ?? [];
  const space = textWidth(" ", fontSize, monospace, bold);
  let lines = 1;
  let current = 0;
  for (const token of tokens) {
    if (token === " ") {
      if (current > 0) current += space;
      continue;
    }
    const width = textWidth(token, fontSize, monospace, bold);
    if (current + width <= available) {
      current += width;
      continue;
    }
    if (current > 0) {
      lines++;
      current = 0;
    }
    if (width <= available) {
      current = width;
      continue;
    }
    // Break an over-long word character by character.
    for (const ch of token) {
      const w = textWidth(ch, fontSize, monospace, bold);
      if (current + w > available && current > 0) {
        lines++;
        current = 0;
      }
      current += w;
    }
  }
  return lines;
}

/** Row height needed to show `lines` lines of text, including the row's bottom border. */
export function rowHeightForLines(lines: number, m: TableMetrics): number {
  return lines * m.lineHeight + 2 * m.cellPaddingY + m.border;
}

/** Inner text width available in a column of the given width. */
export function contentWidth(columnWidth: number, m: TableMetrics): number {
  return columnWidth - 2 * m.cellPaddingX - m.border;
}

export function measureTable(table: Table, m: TableMetrics): TableSize {
  const columns = new Map(table.columns.map((c) => [c.id, c]));
  const minRow = rowHeightForLines(1, m);
  const rowHeights = table.rows.map(() => minRow);
  const spanning: Array<{ start: number; span: number; height: number }> = [];

  table.rows.forEach((row, i) => {
    for (const cell of row.cells) {
      const column = columns.get(cell.columnId);
      const width = contentWidth(column?.width ?? 100, m);
      // Group cells are drawn bold.
      const bold = column?.role === "group";
      const lines = Math.min(m.maxLines, countLines(cell.text, width, m.fontSize, cell.code ?? false, bold));
      const height = rowHeightForLines(lines, m);
      const span = cell.rowSpan ?? 1;
      if (span <= 1) rowHeights[i] = Math.max(rowHeights[i]!, height);
      else spanning.push({ start: i, span, height });
    }
  });
  // A merged cell that needs more room than its rows provide grows its last row.
  for (const { start, span, height } of spanning) {
    const end = Math.min(start + span, rowHeights.length);
    const available = rowHeights.slice(start, end).reduce((a, b) => a + b, 0);
    if (height > available) rowHeights[end - 1]! += height - available;
  }

  const width = table.columns.reduce((sum, c) => sum + c.width, 0) + 2 * m.border;
  // Top border + title + header; the last row's bottom border closes the box.
  const bodyOffset = m.border + m.titleHeight + m.headerHeight;
  const height = bodyOffset + rowHeights.reduce((a, b) => a + b, 0);
  return { width, height, bodyOffset, rowHeights };
}

export function rectRight(r: Rectangle): number {
  return r.x + r.width;
}

export function rectBottom(r: Rectangle): number {
  return r.y + r.height;
}
