import { formatFieldRef, type FieldRef } from "../domain/model.js";
import type { Cell } from "../diagram/model.js";
import type { Lineage } from "../analysis/lineage.js";
import { escapeHtml, htmlId } from "../renderer/escape.js";
import { FONT_FAMILY, MONO_FONT_FAMILY } from "../renderer/style.js";

/** File names of the generated documents, relative to each other. */
export const DOCUMENT_FILES = {
  index: "index.html",
  fieldDefinitions: "field-definitions.html",
  fieldMappings: "field-mappings.html",
  programSpecs: "program-specs.html",
} as const;

export const diagramFile = (diagramId: string) => `${diagramId}.html`;

export interface NavLink {
  href: string;
  label: string;
}

/** Links shown at the top of every page of a documentation site. */
export function siteNav(): NavLink[] {
  return [
    { href: DOCUMENT_FILES.index, label: "Contents" },
    { href: DOCUMENT_FILES.fieldDefinitions, label: "Field Definitions" },
    { href: DOCUMENT_FILES.fieldMappings, label: "Field Mappings" },
    { href: DOCUMENT_FILES.programSpecs, label: "Program Specifications" },
  ];
}

export function renderNav(links: NavLink[], current?: string): string {
  if (links.length === 0) return "";
  const items = links
    .map((l) => (l.href === current ? `<li><strong>${escapeHtml(l.label)}</strong></li>` : `<li><a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a></li>`))
    .join("");
  return `<nav class="ff-nav"><ul>${items}</ul></nav>`;
}

export interface PageOptions {
  title: string;
  /** File name of this page, to highlight it in the navigation. */
  file: string;
  lead?: string;
  body: string;
  /** Table of contents entries: anchor id and label. */
  toc?: Array<{ id: string; label: string }>;
  /** Navigation bar links (default: the documentation site's, see siteNav). */
  nav?: NavLink[];
}

export function documentPage(options: PageOptions): string {
  const lead = options.lead ? `<p class="ff-lead">${escapeHtml(options.lead)}</p>` : "";
  const toc =
    options.toc && options.toc.length > 0
      ? `<nav class="ff-toc"><h2>Contents</h2><ol>${options.toc.map((t) => `<li><a href="#${t.id}">${escapeHtml(t.label)}</a></li>`).join("")}</ol></nav>`
      : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="fieldflow">
<title>${escapeHtml(options.title)}</title>
<style>
${DOCUMENT_STYLESHEET}</style>
</head>
<body>
${renderNav(options.nav ?? siteNav(), options.file)}
<main class="ff-doc">
<h1>${escapeHtml(options.title)}</h1>
${lead}
${toc}
${options.body}
</main>
</body>
</html>
`;
}

// Anchors shared between documents.
export const anchors = {
  messageType: (typeId: string) => htmlId("type", typeId),
  field: (typeId: string, fieldId: string) => htmlId("field", typeId, fieldId),
  message: (messageId: string) => htmlId("message", messageId),
  mapping: (messageId: string) => htmlId("mapping", messageId),
  program: (programId: string) => htmlId("program", programId),
  operation: (programId: string, operationId: string) => htmlId("operation", programId, operationId),
};

/** Label "name (id)", or just the id when there is no distinct name. */
export function label(id: string, name?: string): string {
  return name && name !== id ? `${name} (${id})` : id;
}

export function code(text: string): string {
  return `<code>${escapeHtml(text)}</code>`;
}

/** Multi-line text with line breaks kept. */
export function text(value: string | undefined): string {
  return value ? escapeHtml(value).replace(/\n/g, "<br>") : "";
}

export function list(items: string[], empty = '<span class="ff-none">—</span>'): string {
  if (items.length === 0) return empty;
  if (items.length === 1) return items[0]!;
  return `<ul class="ff-list">${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
}

/** The group cells starting at row `i` (merged cells carry their rowspan). */
export function groupCellsHtml(groupCells: Array<Array<Cell | undefined>>, i: number): string {
  return groupCells
    .map((cells) => cells[i])
    .filter((cell) => cell !== undefined)
    .map((cell) => `<td class="ff-group"${cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ""}>${escapeHtml(cell.text)}</td>`)
    .join("");
}

/** A field reference linked to its definition, with the field's name. */
export function fieldRefLink(ref: FieldRef, lineage: Lineage): string {
  const resolved = lineage.resolver.resolveFieldRef(ref);
  if (!resolved) return code(formatFieldRef(ref));
  const href = `${DOCUMENT_FILES.fieldDefinitions}#${anchors.field(resolved.messageType.id, resolved.field.id)}`;
  const name = resolved.field.name ? ` <span class="ff-muted">${escapeHtml(resolved.field.name)}</span>` : "";
  return `<a href="${href}">${code(formatFieldRef(ref))}</a>${name}`;
}

export function operationLink(programId: string, operationId: string): string {
  return `<a href="${DOCUMENT_FILES.programSpecs}#${anchors.operation(programId, operationId)}">${code(`${programId}.${operationId}`)}</a>`;
}

export function programLink(programId: string, name?: string): string {
  return `<a href="${DOCUMENT_FILES.programSpecs}#${anchors.program(programId)}">${escapeHtml(label(programId, name))}</a>`;
}

export function messageLink(messageId: string, name?: string): string {
  return `<a href="${DOCUMENT_FILES.fieldMappings}#${anchors.mapping(messageId)}">${escapeHtml(label(messageId, name))}</a>`;
}

export function messageTypeLink(typeId: string, name?: string): string {
  return `<a href="${DOCUMENT_FILES.fieldDefinitions}#${anchors.messageType(typeId)}">${escapeHtml(label(typeId, name))}</a>`;
}

const DOCUMENT_STYLESHEET = `
:root {
  --ff-border: #cbd2db;
  --ff-text: #1f2937;
  --ff-muted: #64748b;
  --ff-accent: #1d4ed8;
  --ff-head: #f1f3f6;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: var(--ff-text); font-family: ${FONT_FAMILY}; font-size: 13px; line-height: 1.6; }
a { color: var(--ff-accent); text-decoration: none; }
a:hover { text-decoration: underline; }
code { font-family: ${MONO_FONT_FAMILY}; font-size: 12px; }
.ff-nav { position: sticky; top: 0; z-index: 2; background: #1f2937; }
.ff-nav ul { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 0; padding: 8px 32px; list-style: none; font-size: 12px; }
.ff-nav a { color: #cbd5e1; }
.ff-nav strong { color: #fff; }
.ff-doc { max-width: 1600px; padding: 24px 32px 64px; }
h1 { font-size: 22px; margin: 0 0 8px; }
h2 { font-size: 17px; margin: 40px 0 8px; padding-bottom: 4px; border-bottom: 2px solid var(--ff-border); }
h3 { font-size: 14px; margin: 24px 0 6px; }
.ff-lead, .ff-description { color: var(--ff-muted); white-space: pre-line; margin: 0 0 12px; }
.ff-toc { margin: 16px 0 8px; }
.ff-toc h2 { font-size: 13px; margin: 0 0 4px; border: 0; }
.ff-toc ol { margin: 0; padding-left: 22px; columns: 2; column-gap: 32px; }
.ff-meta { display: grid; grid-template-columns: max-content 1fr; gap: 2px 16px; margin: 0 0 12px; }
.ff-meta dt { color: var(--ff-muted); }
.ff-meta dd { margin: 0; }
.ff-meta ul { display: inline; margin: 0; padding: 0; list-style: none; }
.ff-meta li { display: inline; }
.ff-meta li + li::before { content: ", "; }
.ff-table-wrap { overflow-x: auto; margin: 8px 0 16px; }
table.ff-doc-table { border-collapse: collapse; width: 100%; }
.ff-doc-table th, .ff-doc-table td { border: 1px solid var(--ff-border); padding: 4px 8px; vertical-align: top; text-align: left; }
.ff-doc-table th { background: var(--ff-head); font-weight: 600; white-space: nowrap; }
.ff-doc-table td.ff-num { text-align: right; color: var(--ff-muted); white-space: nowrap; }
.ff-doc-table td.ff-group { background: #f8fafc; font-weight: 600; }
.ff-doc-table td.ff-nowrap { white-space: nowrap; }
.ff-doc-table tr:target, .ff-doc-table tr:target td { background: #fef9c3; }
.ff-list { margin: 0; padding-left: 16px; }
.ff-none, .ff-muted { color: var(--ff-muted); }
.ff-badge { display: inline-block; padding: 0 6px; border-radius: 3px; font-size: 11px; line-height: 17px; white-space: nowrap; background: #e2e8f0; color: #334155; }
.ff-badge.warn { background: #fef3c7; color: #92400e; }
.ff-badge.unused { background: #f1f5f9; color: #94a3b8; }
.ff-stats { color: var(--ff-muted); margin: 0 0 4px; }
.ff-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; padding: 0; list-style: none; }
.ff-cards li { border: 1px solid var(--ff-border); border-radius: 6px; padding: 12px 14px; }
.ff-cards strong { display: block; font-size: 14px; }
.ff-cards p { margin: 4px 0 0; color: var(--ff-muted); }
@media print {
  .ff-nav { display: none; }
  h2 { break-before: page; }
  .ff-doc-table tr { break-inside: avoid; }
}
`.trimStart();
