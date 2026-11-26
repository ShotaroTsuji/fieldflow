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
 * プログラム変換仕様書: for every program, the messages it reads and writes and
 * each operation with its inputs, outputs, condition and expression, grouped
 * like the program table in the diagrams.
 */
export function renderProgramSpecs(spec: Specification, lineage = new Lineage(spec)): string {
  const summary = `<h2>プログラム一覧</h2>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>プログラム</th><th>処理数</th><th>入力メッセージ</th><th>出力メッセージ</th><th>説明</th></tr></thead>
<tbody>
${spec.programs
  .map((p) => {
    const io = lineage.programIo(p);
    return `<tr><td><a href="#${anchors.program(p.id)}">${escapeHtml(label(p.id, p.name))}</a></td><td class="ff-num">${p.operations.length}</td><td>${list(io.inputs.map((m) => messageLink(m.id, m.name)))}</td><td>${list(io.outputs.map((m) => messageLink(m.id, m.name)))}</td><td>${text(p.description)}</td></tr>`;
  })
  .join("\n")}
</tbody></table></div>`;

  return documentPage({
    title: "プログラム変換仕様書",
    file: DOCUMENT_FILES.programSpecs,
    lead: "プログラムごとの変換処理の仕様。処理の並び順は記述順であり、実行順序を表すものではない。",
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
    "<th>No.</th><th>処理ID</th><th>処理名</th><th>種別</th><th>入力フィールド</th><th>出力フィールド</th><th>条件</th><th>変換式</th><th>変換内容</th>",
  ].join("");
  const rows = program.operations
    .map((op, i) => {
      const groups = groupCellsHtml(groupCells, i);
      const inputs = list(op.inputs.map((r) => fieldRefLink(r, lineage)), '<span class="ff-muted">なし</span>');
      const outputs = list(op.outputs.map((r) => fieldRefLink(r, lineage)), '<span class="ff-muted">なし</span>');
      return `<tr id="${anchors.operation(program.id, op.id)}">${groups}<td class="ff-num">${i + 1}</td><td class="ff-nowrap">${code(op.id)}</td><td>${escapeHtml(op.name ?? "")}</td><td><span class="ff-badge">${cardinality(op)}</span></td><td>${inputs}</td><td>${outputs}</td><td>${op.condition ? code(op.condition) : ""}</td><td>${op.expression ? code(op.expression) : ""}</td><td>${text(op.description)}</td></tr>`;
    })
    .join("\n");

  const io = lineage.programIo(program);
  const messages = (items: typeof io.inputs) =>
    items.length > 0 ? `<ul>${items.map((m) => `<li>${messageLink(m.id, m.name)}</li>`).join("")}</ul>` : '<span class="ff-none">なし</span>';
  const groupRows = groupColumns.flatMap((column) =>
    column.groups.map((g) => {
      const description = program.groups.find((x) => x.id === g.id && x.column === g.column)?.description;
      return `<tr><td>${escapeHtml(column.title)}</td><td class="ff-nowrap">${code(g.id)}</td><td>${escapeHtml(g.name ?? "")}</td><td>${g.members.map(code).join("、")}</td><td>${text(description)}</td></tr>`;
    }),
  );
  const groups =
    groupRows.length > 0
      ? `<h3>処理グループ</h3>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr><th>グループ列</th><th>グループID</th><th>名称</th><th>対象処理</th><th>説明</th></tr></thead>
<tbody>
${groupRows.join("\n")}
</tbody></table></div>`
      : "";

  return `<section id="${anchors.program(program.id)}">
<h2>${escapeHtml(label(program.id, program.name))}</h2>
${program.description ? `<p class="ff-description">${escapeHtml(program.description)}</p>` : ""}
<dl class="ff-meta">
<dt>ID</dt><dd>${code(program.id)}</dd>
<dt>入力メッセージ</dt><dd>${messages(io.inputs)}</dd>
<dt>出力メッセージ</dt><dd>${messages(io.outputs)}</dd>
<dt>処理数</dt><dd>${program.operations.length}</dd>
</dl>
<div class="ff-table-wrap"><table class="ff-doc-table">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody></table></div>
${groups}
</section>`;
}
