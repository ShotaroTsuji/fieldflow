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
    [DOCUMENT_FILES.fieldDefinitions, "Field Definitions", `Definitions of ${spec.messageTypes.length} message types with ${fieldCount} fields, and a list of ${spec.messages.length} messages.`],
    [DOCUMENT_FILES.fieldMappings, "Field Mappings", "For each field: its sources, the operations that set it, its origin fields and where it is read."],
    [DOCUMENT_FILES.programSpecs, "Program Specifications", `Transformations of ${spec.programs.length} programs with ${operationCount} operations.`],
  ];
  const card = (href: string, title: string, description: string) =>
    `<li><strong><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></strong><p>${escapeHtml(description)}</p></li>`;
  const diagramCards = spec.diagrams.map((d) => {
    const tables = d.placements.length;
    const summary = d.description ?? `${tables} tables`;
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
    title: "Data Flow Documentation",
    file: DOCUMENT_FILES.index,
    lead: `Documents generated from the specification: ${spec.messages.length} messages, ${spec.programs.length} programs, and ${unused} fields that no operation reads or writes.`,
    body: `<h2>Documents</h2>
<ul class="ff-cards">${documents.map(([href, title, description]) => card(href!, title!, description!)).join("")}</ul>
${withDiagrams && diagramCards.length > 0 ? `<h2>Data flow diagrams</h2>\n<ul class="ff-cards">${diagramCards.join("")}</ul>` : ""}`,
  });
}
