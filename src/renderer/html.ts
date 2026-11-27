import type { Diagram } from "../diagram/model.js";
import type { GridLayout } from "../layout/grid.js";
import type { RoutingResult } from "../routing/orthogonal.js";
import { renderNav, type NavLink } from "../documents/page.js";
import { escapeHtml } from "./escape.js";
import { stylesheet } from "./style.js";
import { renderSvg } from "./svg.js";
import { renderTable } from "./table.js";

export interface RenderOptions {
  /** Messages (e.g. validation warnings) listed under the diagram. */
  notes?: string[];
  /** Links to other pages of a documentation site, shown above the diagram. */
  nav?: NavLink[];
}

/**
 * Turn a laid-out, routed diagram into a self-contained HTML document.
 * No JavaScript, no external resources: tables are absolutely positioned at the
 * computed coordinates and the SVG overlay shares the same coordinate system.
 */
export function renderHtml(diagram: Diagram, layout: GridLayout, routing: RoutingResult, options: RenderOptions = {}): string {
  const tablesById = new Map(diagram.tables.map((t) => [t.id, t]));
  const ordered = [...layout.tables].sort(
    (a, b) => kindOrder(tablesById.get(a.tableId)?.kind) - kindOrder(tablesById.get(b.tableId)?.kind),
  );
  const tables = ordered
    .map((geometry) => renderTable(tablesById.get(geometry.tableId)!, geometry, layout.metrics))
    .join("\n");
  const svg = renderSvg({
    width: layout.width,
    height: layout.height,
    routes: routing.routes,
    junctions: routing.junctions,
    fallback: routing.unrouted,
  });

  const description = diagram.description ? `<p>${escapeHtml(diagram.description)}</p>` : "";
  const notes = options.notes ?? [];
  const notesHtml =
    notes.length > 0
      ? `<section class="ff-diagnostics"><h2>Notes</h2><ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul></section>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="fieldflow">
<title>${escapeHtml(diagram.title)}</title>
<style>
${stylesheet(layout.metrics)}</style>
</head>
<body>
${renderNav(options.nav ?? [])}
<header class="ff-page-header">
<h1>${escapeHtml(diagram.title)}</h1>
${description}
<ul class="ff-legend">
<li><span class="ff-swatch message"></span>Message</li>
<li><span class="ff-swatch program"></span>Program</li>
<li><span class="ff-line input"></span>Input (field → operation)</li>
<li><span class="ff-line output"></span>Output (operation → field)</li>
<li><span class="ff-dot"></span>Branch / merge point</li>
</ul>
</header>
<div class="diagram" style="width:${layout.width}px;height:${layout.height}px">
<div class="tables">
${tables}
</div>
${svg}
</div>
${notesHtml}
</body>
</html>
`;
}

function kindOrder(kind: string | undefined): number {
  return kind === "message" ? 0 : 1;
}
