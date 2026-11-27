import type { TableMetrics } from "../layout/geometry.js";

export const FONT_FAMILY =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic UI", Meiryo, system-ui, sans-serif';
export const MONO_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

export const COLORS = {
  input: "#2563eb",
  output: "#059669",
  junction: "#1f2937",
};

/**
 * Stylesheet for the generated page. Every size that affects geometry comes
 * from the same metrics the layout engine used, so tables and SVG lines agree.
 */
export function stylesheet(m: TableMetrics): string {
  return `
:root {
  --ff-border: #9aa4b2;
  --ff-grid: #d5dae1;
  --ff-text: #1f2937;
  --ff-muted: #64748b;
  --ff-message: #e0ecff;
  --ff-message-strong: #1d4ed8;
  --ff-program: #fdf0d5;
  --ff-program-strong: #b45309;
  --ff-input: ${COLORS.input};
  --ff-output: ${COLORS.output};
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #f6f7f9; color: var(--ff-text); font-family: ${FONT_FAMILY}; }
.ff-nav { background: #1f2937; }
.ff-nav ul { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 0; padding: 8px 48px; list-style: none; font-size: 12px; }
.ff-nav a { color: #cbd5e1; text-decoration: none; }
.ff-page-header { padding: 20px 48px 4px; }
.ff-page-header h1 { margin: 0 0 6px; font-size: 20px; }
.ff-page-header p { margin: 0 0 8px; color: var(--ff-muted); font-size: 13px; max-width: 960px; white-space: pre-line; }
.ff-legend { display: flex; flex-wrap: wrap; gap: 18px; margin: 8px 0 0; padding: 0; list-style: none; font-size: 12px; color: var(--ff-muted); }
.ff-legend li { display: flex; align-items: center; gap: 6px; }
.ff-swatch { display: inline-block; width: 14px; height: 14px; border: 1px solid var(--ff-border); }
.ff-swatch.message { background: var(--ff-message); }
.ff-swatch.program { background: var(--ff-program); }
.ff-line { display: inline-block; width: 26px; height: 0; border-top: 2px solid; }
.ff-line.input { border-color: var(--ff-input); }
.ff-line.output { border-color: var(--ff-output); }
.ff-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: ${COLORS.junction}; }

.diagram { position: relative; }
.tables { position: absolute; inset: 0; }
.connections { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }

.ff-table {
  position: absolute;
  border: ${m.border}px solid var(--ff-border);
  border-bottom: 0;
  background: #fff;
  overflow: hidden;
  font-size: ${m.fontSize}px;
  line-height: ${m.lineHeight}px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.ff-title {
  height: ${m.titleHeight}px;
  padding: 4px ${m.cellPaddingX}px;
  border-bottom: ${m.border}px solid var(--ff-border);
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow: hidden;
  white-space: nowrap;
}
.ff-title .ff-name { font-weight: 700; font-size: 13px; line-height: 17px; overflow: hidden; text-overflow: ellipsis; }
.ff-title .ff-sub { font-family: ${MONO_FONT_FAMILY}; font-size: 11px; line-height: 14px; color: var(--ff-muted); overflow: hidden; text-overflow: ellipsis; }
.ff-kind { display: inline-block; margin-right: 6px; padding: 0 5px; border-radius: 3px; font-size: 10px; line-height: 15px; font-weight: 700; letter-spacing: 0.04em; color: #fff; vertical-align: 1px; }
.ff-message .ff-title { background: var(--ff-message); }
.ff-message .ff-kind { background: var(--ff-message-strong); }
.ff-program .ff-title { background: var(--ff-program); }
.ff-program .ff-kind { background: var(--ff-program-strong); }

.ff-table table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; }
.ff-table th, .ff-table td {
  padding: 0;
  border-right: ${m.border}px solid var(--ff-grid);
  border-bottom: ${m.border}px solid var(--ff-grid);
  vertical-align: top;
  text-align: left;
}
.ff-table tr > :last-child { border-right: 0; }
.ff-table th { background: #f1f3f6; font-weight: 600; color: #475569; border-bottom-color: var(--ff-border); }
.ff-table tbody tr:last-child > td, .ff-table td.ff-span-end { border-bottom-color: var(--ff-border); }
.ff-c {
  padding: ${m.cellPaddingY}px ${m.cellPaddingX}px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: safe center;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
th .ff-c { white-space: nowrap; overflow-wrap: normal; text-overflow: ellipsis; }
.ff-code { font-family: ${MONO_FONT_FAMILY}; font-size: ${m.fontSize}px; }
td.ff-group { background: #f8fafc; font-weight: 600; }
.ff-message td.ff-group { color: var(--ff-message-strong); }
.ff-program td.ff-group { color: var(--ff-program-strong); }

.ff-edge { fill: none; stroke-width: 1.5; stroke-linejoin: miter; }
.ff-edge.input { stroke: var(--ff-input); }
.ff-edge.output { stroke: var(--ff-output); }
.ff-edge.fallback { stroke-dasharray: 4 3; }
.ff-junction { fill: ${COLORS.junction}; stroke: #fff; stroke-width: 1; }
/* Selecting lines without JavaScript: clicking a line focuses its net (the
   lines joined by branch / merge points), which is highlighted while the
   others fade until something else is clicked. */
.ff-hit { fill: none; stroke: transparent; stroke-width: 8; pointer-events: stroke; cursor: pointer; }
.ff-net { outline: none; }
.ff-net:focus .ff-edge { stroke-width: 3; }
.connections:focus-within .ff-net:not(:focus) { opacity: 0.2; }

.ff-diagnostics { margin: 0 48px 32px; font-size: 12px; color: #92400e; }
@media print { html, body { background: #fff; } .ff-nav { display: none; } .ff-table { box-shadow: none; } }
`.trimStart();
}
