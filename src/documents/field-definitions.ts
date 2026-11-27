import { groupColumnCells, orderedGroupColumns, type ResolvedGroupColumn } from "../compiler/compiler.js";
import type { MessageType, Specification } from "../domain/model.js";
import { Lineage } from "../analysis/lineage.js";
import { escapeHtml } from "../renderer/escape.js";
import {
  anchors,
  code,
  DOCUMENT_FILES,
  documentPage,
  groupCellsHtml,
  label,
  list,
  messageLink,
  messageTypeLink,
  programLink,
  text,
} from "./page.js";

/**
 * Field definitions: every message type with its fields, logical groups and any
 * additional field attributes, followed by the messages that use each type.
 */
export function renderFieldDefinitions(spec: Specification, lineage = new Lineage(spec)): string {
  const summary = `<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Message type</th><th>Fields</th><th>Used by messages</th><th>Description</th></tr></thead>
<tbody>
${spec.messageTypes
  .map(
    (t) =>
      `<tr><td>${messageTypeLink(t.id, t.name)}</td><td class="ff-num">${t.fields.length}</td><td>${list(lineage.messagesOfType(t.id).map((m) => messageLink(m.id, m.name)))}</td><td>${text(t.description)}</td></tr>`,
  )
  .join("\n")}
</tbody></table></div>`;

  const sections = spec.messageTypes.map((t) => messageTypeSection(t, lineage)).join("\n");
  const messages = messagesSection(spec, lineage);
  return documentPage({
    title: "Field Definitions",
    file: DOCUMENT_FILES.fieldDefinitions,
    lead: "Field definitions for each message type. Group columns are logical classifications and do not describe the physical data structure.",
    toc: [
      ...spec.messageTypes.map((t) => ({ id: anchors.messageType(t.id), label: label(t.id, t.name) })),
      { id: "messages", label: "Messages" },
    ],
    body: `<h2>Message types</h2>\n${summary}\n${sections}\n${messages}`,
  });
}

function messageTypeSection(type: MessageType, lineage: Lineage): string {
  const groupColumns = orderedGroupColumns(
    type.groupColumns,
    type.groups.map((g) => ({ column: g.column, id: g.id, name: g.name, members: g.fields })),
  );
  const groupCells = groupColumnCells(
    groupColumns,
    type.fields.map((f) => f.id),
  );
  const attributeKeys = [...new Set(type.fields.flatMap((f) => Object.keys(f.attributes)))];

  const head = [
    ...groupColumns.map((c) => `<th>${escapeHtml(c.title)}</th>`),
    "<th>No.</th><th>Field ID</th><th>Field name</th><th>Type</th><th>Length</th><th>Required</th><th>Description</th>",
    ...attributeKeys.map((k) => `<th>${escapeHtml(k)}</th>`),
  ].join("");
  const rows = type.fields
    .map((field, i) => {
      const groups = groupCellsHtml(groupCells, i);
      const required = field.required === undefined ? "" : field.required ? "Yes" : "No";
      const attributes = attributeKeys.map((k) => `<td>${formatAttribute(field.attributes[k])}</td>`).join("");
      return `<tr id="${anchors.field(type.id, field.id)}">${groups}<td class="ff-num">${i + 1}</td><td class="ff-nowrap">${code(field.id)}</td><td>${escapeHtml(field.name ?? "")}</td><td>${field.type ? code(field.type) : ""}</td><td>${escapeHtml(field.length ?? "")}</td><td class="ff-nowrap">${required}</td><td>${text(field.description)}</td>${attributes}</tr>`;
    })
    .join("\n");

  const messages = lineage.messagesOfType(type.id);
  const meta = `<dl class="ff-meta">
<dt>ID</dt><dd>${code(type.id)}</dd>
<dt>Fields</dt><dd>${type.fields.length}</dd>
<dt>Used by messages</dt><dd>${messages.length > 0 ? `<ul>${messages.map((m) => `<li>${messageLink(m.id, m.name)}</li>`).join("")}</ul>` : '<span class="ff-none">None</span>'}</dd>
</dl>`;

  return `<section id="${anchors.messageType(type.id)}">
<h2>${escapeHtml(label(type.id, type.name))}</h2>
${type.description ? `<p class="ff-description">${escapeHtml(type.description)}</p>` : ""}
${meta}
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody></table></div>
${groupsTable(type, groupColumns)}
</section>`;
}

/** Every group of a type with the range of fields it spans and its description. */
function groupsTable(type: MessageType, columns: ResolvedGroupColumn[]): string {
  if (type.groups.length === 0) return "";
  const position = new Map(type.fields.map((f, i) => [f.id, i]));
  const rows = columns.flatMap((column) =>
    column.groups.map((g) => {
      const members = [...g.members].sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
      const first = members[0];
      const last = members.at(-1);
      const range = first === last ? code(first ?? "") : `${code(first ?? "")} – ${code(last ?? "")}`;
      const description = type.groups.find((x) => x.id === g.id && x.column === g.column)?.description;
      return `<tr><td>${escapeHtml(column.title)}</td><td class="ff-nowrap">${code(g.id)}</td><td>${escapeHtml(g.name ?? "")}</td><td>${range} <span class="ff-muted">(${members.length} fields)</span></td><td>${text(description)}</td></tr>`;
    }),
  );
  return `<h3>Groups</h3>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Group column</th><th>Group ID</th><th>Name</th><th>Fields</th><th>Description</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody></table></div>`;
}

function messagesSection(spec: Specification, lineage: Lineage): string {
  const rows = spec.messages
    .map((m) => {
      const type = lineage.resolver.messageTypes.get(m.type);
      return `<tr id="${anchors.message(m.id)}"><td>${messageLink(m.id, m.name)}</td><td>${type ? messageTypeLink(type.id, type.name) : code(m.type)}</td><td>${list(lineage.producersOf(m).map((p) => programLink(p.id, p.name)))}</td><td>${list(lineage.consumersOf(m).map((p) => programLink(p.id, p.name)))}</td><td>${text(m.description)}</td></tr>`;
    })
    .join("\n");
  return `<section id="messages">
<h2>Messages</h2>
<p class="ff-description">Messages that appear in the data flow and their formats (message types).</p>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Message</th><th>Message type</th><th>Written by</th><th>Read by</th><th>Description</th></tr></thead>
<tbody>
${rows}
</tbody></table></div>
</section>`;
}

function formatAttribute(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return text(value);
  if (typeof value === "number" || typeof value === "boolean") return escapeHtml(String(value));
  return code(JSON.stringify(value));
}
