import type { Specification } from "../domain/model.js";
import { Lineage } from "../analysis/lineage.js";
import { renderDiagram, ValidationFailedError, type LayoutAndRoutingOptions, type RenderedDiagram } from "../pipeline.js";
import { escapeHtml } from "../renderer/escape.js";
import { validateSpecification, type Diagnostic } from "../validation/validator.js";
import { renderFieldDefinitions } from "./field-definitions.js";
import { renderFieldMappings } from "./field-mappings.js";
import { diagramFile, DOCUMENT_FILES, documentPage, siteNav } from "./page.js";
import { renderProgramSpecs } from "./program-specs.js";

export interface GeneratedFile {
  /** Path relative to the output directory. */
  path: string;
  content: string;
}

export interface DocumentationSite {
  files: GeneratedFile[];
  diagnostics: Diagnostic[];
  diagrams: RenderedDiagram[];
}

export interface DocumentationOptions extends LayoutAndRoutingOptions {
  /** Also render every diagram (default true). */
  diagrams?: boolean;
}

/**
 * Generate the documentation set of a specification: an index page, the
 * field definitions, the field mapping list, the program specifications and
 * every diagram, all cross-linked static HTML files in one directory.
 */
export function buildDocumentation(spec: Specification, options: DocumentationOptions = {}): DocumentationSite {
  const validation = validateSpecification(spec);
  if (!validation.ok) throw new ValidationFailedError(validation.diagnostics);
  const lineage = new Lineage(spec);
  const diagrams =
    options.diagrams === false ? [] : spec.diagrams.map((d) => renderDiagram(spec, d.id, { ...options, nav: siteNav() }));

  const files: GeneratedFile[] = [
    { path: DOCUMENT_FILES.index, content: renderIndex(spec, lineage, options.diagrams !== false) },
    { path: DOCUMENT_FILES.fieldDefinitions, content: renderFieldDefinitions(spec, lineage) },
    { path: DOCUMENT_FILES.fieldMappings, content: renderFieldMappings(spec, lineage) },
    { path: DOCUMENT_FILES.programSpecs, content: renderProgramSpecs(spec, lineage) },
    ...diagrams.map((d) => ({ path: diagramFile(d.diagramId), content: d.html })),
  ];
  return { files, diagnostics: validation.diagnostics, diagrams };
}

function renderIndex(spec: Specification, lineage: Lineage, withDiagrams: boolean): string {
  const fieldCount = spec.messageTypes.reduce((n, t) => n + t.fields.length, 0);
  const operationCount = spec.programs.reduce((n, p) => n + p.operations.length, 0);
  const documents = [
    [DOCUMENT_FILES.fieldDefinitions, "フィールド定義書", `メッセージ型 ${spec.messageTypes.length} 件、フィールド ${fieldCount} 件の定義と、メッセージ ${spec.messages.length} 件の一覧。`],
    [DOCUMENT_FILES.fieldMappings, "フィールドマッピング一覧表", "フィールドごとの設定元・変換処理・起点フィールド・参照先。"],
    [DOCUMENT_FILES.programSpecs, "プログラム変換仕様書", `プログラム ${spec.programs.length} 件、処理 ${operationCount} 件の変換仕様。`],
  ];
  const card = (href: string, title: string, description: string) =>
    `<li><strong><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></strong><p>${escapeHtml(description)}</p></li>`;
  const diagramCards = spec.diagrams.map((d) => {
    const tables = d.placements.length;
    const summary = d.description ?? `${tables} 個の表`;
    return card(diagramFile(d.id), d.name ?? d.id, summary);
  });
  const unused = spec.messages.reduce((n, m) => {
    const fields = lineage.resolver.messageTypes.get(m.type)?.fields ?? [];
    return n + fields.filter((f) => {
      const usage = lineage.fieldUsage({ message: m.id, field: f.id });
      return usage.readers.length === 0 && usage.writers.length === 0;
    }).length;
  }, 0);

  return documentPage({
    title: "データフロー仕様ドキュメント",
    file: DOCUMENT_FILES.index,
    lead: `仕様データから生成されたドキュメント一式。メッセージ ${spec.messages.length} 件、プログラム ${spec.programs.length} 件、どの処理からも参照・設定されないフィールド ${unused} 件。`,
    body: `<h2>ドキュメント</h2>
<ul class="ff-cards">${documents.map(([href, title, description]) => card(href!, title!, description!)).join("")}</ul>
${withDiagrams && diagramCards.length > 0 ? `<h2>データフロー図</h2>\n<ul class="ff-cards">${diagramCards.join("")}</ul>` : ""}`,
  });
}
