import { formatFieldRef, type Message, type Specification } from "../domain/model.js";
import { cardinality, Lineage } from "../analysis/lineage.js";
import { escapeHtml } from "../renderer/escape.js";
import {
  anchors,
  code,
  DOCUMENT_FILES,
  documentPage,
  fieldRefLink,
  label,
  list,
  messageTypeLink,
  operationLink,
  programLink,
  text,
} from "./page.js";

/**
 * Field mapping list: for every message, each field with the operations
 * that set it, the fields it is set from, the conditions and expressions, the
 * fields its value originally comes from and the operations that read it.
 */
export function renderFieldMappings(spec: Specification, lineage = new Lineage(spec)): string {
  const summaryRows = spec.messages
    .map((m) => {
      const fields = lineage.resolver.messageTypes.get(m.type)?.fields ?? [];
      const set = fields.filter((f) => lineage.fieldUsage({ message: m.id, field: f.id }).writers.length > 0).length;
      const read = fields.filter((f) => lineage.fieldUsage({ message: m.id, field: f.id }).readers.length > 0).length;
      return `<tr><td><a href="#${anchors.mapping(m.id)}">${escapeHtml(label(m.id, m.name))}</a></td><td class="ff-num">${fields.length}</td><td class="ff-num">${set}</td><td class="ff-num">${read}</td><td>${list(lineage.producersOf(m).map((p) => programLink(p.id, p.name)))}</td><td>${list(lineage.consumersOf(m).map((p) => programLink(p.id, p.name)))}</td></tr>`;
    })
    .join("\n");
  const summary = `<h2>Summary by message</h2>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Message</th><th>Fields</th><th>Fields written</th><th>Fields read</th><th>Written by</th><th>Read by</th></tr></thead>
<tbody>
${summaryRows}
</tbody></table></div>`;

  return documentPage({
    title: "Field Mappings",
    file: DOCUMENT_FILES.fieldMappings,
    lead: "For each message field: where its value comes from, the operations that set it and where it is read. Origin fields are the fields where the value first appears when the transformations are traced upstream.",
    toc: spec.messages.map((m) => ({ id: anchors.mapping(m.id), label: label(m.id, m.name) })),
    body: `${summary}\n${spec.messages.map((m) => messageSection(m, lineage)).join("\n")}`,
  });
}

function messageSection(message: Message, lineage: Lineage): string {
  const type = lineage.resolver.messageTypes.get(message.type);
  const fields = type?.fields ?? [];
  const rows: string[] = [];
  fields.forEach((field, i) => {
    const ref = { message: message.id, field: field.id };
    const { writers, readers } = lineage.fieldUsage(ref);
    const unused = writers.length === 0 && readers.length === 0;
    const span = Math.max(1, writers.length);
    const rowSpan = span > 1 ? ` rowspan="${span}"` : "";
    const badges = [
      writers.length > 1 ? '<span class="ff-badge warn">multiple writers</span>' : "",
      unused ? '<span class="ff-badge unused">unused</span>' : "",
    ].join(" ");
    const fieldCells = `<td class="ff-num"${rowSpan}>${i + 1}</td><td class="ff-nowrap"${rowSpan}>${code(field.id)} ${badges}</td><td${rowSpan}>${escapeHtml(field.name ?? "")}</td>`;
    // A field nobody sets is an origin itself; a field set only from constants has no origin.
    const origins = writers.length > 0 ? lineage.originsOf(ref).map((o) => fieldRefLink(o, lineage)) : [];
    const noOrigin = writers.length > 0 ? '<span class="ff-muted">constant</span>' : '<span class="ff-none">—</span>';
    const originCell = `<td${rowSpan}>${list(origins, noOrigin)}</td>`;
    const readerCell = `<td${rowSpan}>${list(readers.map((r) => operationLink(r.program.id, r.operation.id)))}</td>`;
    if (writers.length === 0) {
      rows.push(`<tr id="${mappingRowId(message, field.id)}" class="${unused ? "ff-unused" : ""}">${fieldCells}<td colspan="5"><span class="ff-none">—</span></td>${originCell}${readerCell}</tr>`);
      return;
    }
    writers.forEach((w, k) => {
      const op = w.operation;
      const sources = op.inputs.length > 0 ? list(op.inputs.map((input) => fieldRefLink(input, lineage))) : '<span class="ff-muted">(no inputs)</span>';
      const cells = `<td>${sources}</td><td class="ff-nowrap">${operationLink(w.program.id, op.id)}<br><span class="ff-muted">${escapeHtml(op.name ?? "")}</span></td><td><span class="ff-badge">${cardinality(op)}</span></td><td>${op.condition ? code(op.condition) : ""}</td><td>${op.expression ? code(op.expression) : text(op.description)}</td>`;
      rows.push(k === 0 ? `<tr id="${mappingRowId(message, field.id)}">${fieldCells}${cells}${originCell}${readerCell}</tr>` : `<tr>${cells}</tr>`);
    });
  });

  const programs = (title: string, items: string[]) => `<dt>${title}</dt><dd>${items.length > 0 ? `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>` : '<span class="ff-none">None</span>'}</dd>`;
  return `<section id="${anchors.mapping(message.id)}">
<h2>${escapeHtml(label(message.id, message.name))}</h2>
${message.description ? `<p class="ff-description">${escapeHtml(message.description)}</p>` : ""}
<dl class="ff-meta">
<dt>Message type</dt><dd>${type ? messageTypeLink(type.id, type.name) : code(message.type)}</dd>
${programs("Written by", lineage.producersOf(message).map((p) => programLink(p.id, p.name)))}
${programs("Read by", lineage.consumersOf(message).map((p) => programLink(p.id, p.name)))}
</dl>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>No.</th><th>Field ID</th><th>Field name</th><th>Source fields</th><th>Operation</th><th>Kind</th><th>Condition</th><th>Expression / description</th><th>Origin fields</th><th>Read by</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody></table></div>
</section>`;
}

function mappingRowId(message: Message, fieldId: string): string {
  return `${anchors.mapping(message.id)}--${formatFieldRef({ message: message.id, field: fieldId }).replace(/[^A-Za-z0-9_-]/g, "_")}`;
}
