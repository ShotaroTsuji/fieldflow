import { groupColumnCells, orderedGroupColumns } from "../compiler/compiler.js";
import type { Program, Specification } from "../domain/model.js";
import { cardinality, Lineage } from "../analysis/lineage.js";
import { escapeHtml } from "../renderer/escape.js";
import {
  anchors,
  code,
  DOCUMENT_FILES,
  documentPage,
  groupCellsHtml,
  fieldRefLink,
  label,
  list,
  messageLink,
  text,
} from "./page.js";

/**
 * Program specifications: for every program, the messages it reads and writes and
 * each operation with its inputs, outputs, condition and expression, grouped
 * like the program table in the diagrams.
 */
export function renderProgramSpecs(spec: Specification, lineage = new Lineage(spec)): string {
  const summary = `<h2>Programs</h2>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Program</th><th>Operations</th><th>Input messages</th><th>Output messages</th><th>Description</th></tr></thead>
<tbody>
${spec.programs
  .map((p) => {
    const io = lineage.programIo(p);
    return `<tr><td><a href="#${anchors.program(p.id)}">${escapeHtml(label(p.id, p.name))}</a></td><td class="ff-num">${p.operations.length}</td><td>${list(io.inputs.map((m) => messageLink(m.id, m.name)))}</td><td>${list(io.outputs.map((m) => messageLink(m.id, m.name)))}</td><td>${text(p.description)}</td></tr>`;
  })
  .join("\n")}
</tbody></table></div>`;

  return documentPage({
    title: "Program Specifications",
    file: DOCUMENT_FILES.programSpecs,
    lead: "The transformations performed by each program. Operations are listed in the order they are written, which is not necessarily the order they run in.",
    toc: spec.programs.map((p) => ({ id: anchors.program(p.id), label: label(p.id, p.name) })),
    body: `${summary}\n${spec.programs.map((p) => programSection(p, lineage)).join("\n")}`,
  });
}

function programSection(program: Program, lineage: Lineage): string {
  const groupColumns = orderedGroupColumns(
    program.groupColumns,
    program.groups.map((g) => ({ column: g.column, id: g.id, name: g.name, members: g.operations })),
  );
  const groupCells = groupColumnCells(
    groupColumns,
    program.operations.map((o) => o.id),
  );
  const head = [
    ...groupColumns.map((c) => `<th>${escapeHtml(c.title)}</th>`),
    "<th>No.</th><th>Operation ID</th><th>Operation</th><th>Kind</th><th>Input fields</th><th>Output fields</th><th>Condition</th><th>Expression</th><th>Description</th>",
  ].join("");
  const rows = program.operations
    .map((op, i) => {
      const groups = groupCellsHtml(groupCells, i);
      const inputs = list(op.inputs.map((r) => fieldRefLink(r, lineage)), '<span class="ff-muted">None</span>');
      const outputs = list(op.outputs.map((r) => fieldRefLink(r, lineage)), '<span class="ff-muted">None</span>');
      return `<tr id="${anchors.operation(program.id, op.id)}">${groups}<td class="ff-num">${i + 1}</td><td class="ff-nowrap">${code(op.id)}</td><td>${escapeHtml(op.name ?? "")}</td><td><span class="ff-badge">${cardinality(op)}</span></td><td>${inputs}</td><td>${outputs}</td><td>${op.condition ? code(op.condition) : ""}</td><td>${op.expression ? code(op.expression) : ""}</td><td>${text(op.description)}</td></tr>`;
    })
    .join("\n");

  const io = lineage.programIo(program);
  const messages = (items: typeof io.inputs) =>
    items.length > 0 ? `<ul>${items.map((m) => `<li>${messageLink(m.id, m.name)}</li>`).join("")}</ul>` : '<span class="ff-none">None</span>';
  const groupRows = groupColumns.flatMap((column) =>
    column.groups.map((g) => {
      const description = program.groups.find((x) => x.id === g.id && x.column === g.column)?.description;
      return `<tr><td>${escapeHtml(column.title)}</td><td class="ff-nowrap">${code(g.id)}</td><td>${escapeHtml(g.name ?? "")}</td><td>${g.members.map(code).join(", ")}</td><td>${text(description)}</td></tr>`;
    }),
  );
  const groups =
    groupRows.length > 0
      ? `<h3>Operation groups</h3>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>Group column</th><th>Group ID</th><th>Name</th><th>Operations</th><th>Description</th></tr></thead>
<tbody>
${groupRows.join("\n")}
</tbody></table></div>`
      : "";

  return `<section id="${anchors.program(program.id)}">
<h2>${escapeHtml(label(program.id, program.name))}</h2>
${program.description ? `<p class="ff-description">${escapeHtml(program.description)}</p>` : ""}
<dl class="ff-meta">
<dt>ID</dt><dd>${code(program.id)}</dd>
<dt>Input messages</dt><dd>${messages(io.inputs)}</dd>
<dt>Output messages</dt><dd>${messages(io.outputs)}</dd>
<dt>Operations</dt><dd>${program.operations.length}</dd>
</dl>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody></table></div>
${groups}
</section>`;
}
