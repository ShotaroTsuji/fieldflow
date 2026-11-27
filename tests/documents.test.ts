import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardinality, Lineage } from "../src/analysis/lineage.js";
import { main } from "../src/cli.js";
import { renderFieldDefinitions } from "../src/documents/field-definitions.js";
import { renderFieldMappings } from "../src/documents/field-mappings.js";
import { renderProgramSpecs } from "../src/documents/program-specs.js";
import { buildDocumentation } from "../src/documents/site.js";
import { formatFieldRef, type Operation } from "../src/domain/model.js";
import { loadSpecification, parseSpecification } from "../src/parser/yaml.js";
import { exampleSpec } from "./helpers.js";

const refs = (list: Array<{ message: string; field: string }>) => list.map(formatFieldRef);

describe("lineage", () => {
  const lineage = new Lineage(exampleSpec());

  it("indexes writers and readers of fields", () => {
    const quantity = lineage.fieldUsage({ message: "web_order", field: "quantity" });
    expect(quantity.writers).toEqual([]);
    expect(quantity.readers.map((r) => `${r.program.id}.${r.operation.id}`)).toEqual([
      "order_intake.copy_item",
      "order_intake.calc_subtotal",
    ]);
    const subtotal = lineage.fieldUsage({ message: "order", field: "subtotal" });
    expect(subtotal.writers.map((w) => w.operation.id)).toEqual(["calc_subtotal"]);
    expect(subtotal.readers.map((r) => r.operation.id)).toEqual(["apply_coupon", "calc_shipping_fee", "calc_total"]);
  });

  it("derives the messages each program reads and writes", () => {
    const program = lineage.resolver.programs.get("mail_composer")!;
    expect(lineage.programIo(program).inputs.map((m) => m.id)).toEqual(["web_order", "order", "reservation_request"]);
    expect(lineage.programIo(program).outputs.map((m) => m.id)).toEqual(["confirmation_mail"]);
    expect(lineage.consumersOf(lineage.resolver.messages.get("order")!).map((p) => p.id)).toEqual([
      "order_intake",
      "stock_requester",
      "payment_requester",
      "mail_composer",
    ]);
  });

  it("follows values upstream across several programs to their origin fields", () => {
    // confirmation_mail.total <- order.total <- subtotal, point_discount, shipping_fee <- ...
    expect(refs(lineage.originsOf({ message: "confirmation_mail", field: "total" }))).toEqual([
      "web_order.list_price",
      "web_order.quantity",
      "web_order.coupon_code",
      "web_order.prefecture",
    ]);
    // A field nobody writes is its own origin.
    expect(refs(lineage.originsOf({ message: "web_order", field: "isbn" }))).toEqual(["web_order.isbn"]);
    // A constant has none.
    expect(lineage.originsOf({ message: "order", field: "status" })).toEqual([]);
  });

  it("handles constants and cycles", () => {
    const spec = parseSpecification(`
message_types:
  - id: t
    fields: [{ id: a }, { id: b }, { id: c }]
messages:
  - { id: m, type: t }
programs:
  - id: p
    operations:
      - { id: constant, outputs: [m.a] }
      - { id: loop1, inputs: [m.b], outputs: [m.c] }
      - { id: loop2, inputs: [m.c], outputs: [m.b] }
`);
    const cyclic = new Lineage(spec);
    expect(cyclic.originsOf({ message: "m", field: "a" })).toEqual([]);
    expect(cyclic.originsOf({ message: "m", field: "c" })).toEqual([]);
  });

  it("classifies operations by cardinality", () => {
    const op = (inputs: number, outputs: number): Operation => ({
      id: "x",
      inputs: Array.from({ length: inputs }, (_, i) => ({ message: "m", field: `i${i}` })),
      outputs: Array.from({ length: outputs }, (_, i) => ({ message: "m", field: `o${i}` })),
    });
    expect([op(1, 1), op(2, 1), op(1, 2), op(2, 3), op(0, 1), op(2, 0)].map(cardinality)).toEqual([
      "1:1",
      "N:1",
      "1:N",
      "N:M",
      "0:1",
      "N:0",
    ]);
  });
});

describe("documents", () => {
  const spec = parseSpecification(`
message_types:
  - id: t
    name: Type <T>
    fields:
      - { id: a, name: A, type: string, length: 10, required: true, encoding: "EBCDIC & ASCII" }
      - { id: b, name: B }
      - { id: c, name: C }
      - { id: unused, name: Unused }
    groups:
      - { id: g, name: Header, fields: [a, b] }
messages:
  - { id: src, type: t }
  - { id: dst, type: t }
programs:
  - id: p
    name: Program P
    operations:
      - { id: copy, inputs: [src.a], outputs: [dst.a] }
      - { id: combine, inputs: [src.a, src.b], outputs: [dst.b], condition: "a != ''", expression: "a + b" }
      - { id: also_b, inputs: [src.c], outputs: [dst.b] }
      - { id: constant, outputs: [dst.c] }
    groups:
      - { id: main, name: "main()", column: function, operations: [copy, combine] }
`);

  it("field definitions show groups as merged cells, extra attributes and the messages using the type", () => {
    const html = renderFieldDefinitions(spec);
    expect(html).toContain('<td class="ff-group" rowspan="2">Header</td>');
    expect(html).toContain("<th>encoding</th>");
    expect(html).toContain("EBCDIC &amp; ASCII");
    expect(html).toContain("Type &lt;T&gt; (t)");
    expect(html).toContain('id="field--t--a"');
    expect(html).toContain('href="field-mappings.html#mapping--src"');
    expect(html).not.toContain("<T>");
  });

  it("the field mapping list has a row per writer, origins and readers", () => {
    const html = renderFieldMappings(spec);
    // dst.b has two writers: the field cells span both rows.
    expect(html).toMatch(/<td class="ff-num" rowspan="2">2<\/td><td class="ff-nowrap" rowspan="2"><code>b<\/code> <span class="ff-badge warn">multiple writers<\/span>/);
    expect(html).toContain("<code>a + b</code>");
    expect(html).toContain('<span class="ff-badge">N:1</span>');
    // Constant: no origin field.
    expect(html).toMatch(/<code>p\.constant<\/code>[\s\S]*?<span class="ff-muted">constant<\/span>/);
    expect(html).toContain('<span class="ff-badge unused">unused</span>');
    expect(html).toContain('href="program-specs.html#operation--p--copy"');
  });

  it("program specifications list operations with their groups, inputs and outputs", () => {
    const html = renderProgramSpecs(spec);
    expect(html).toContain('<td class="ff-group" rowspan="2">main()</td>');
    expect(html).toContain('id="operation--p--combine"');
    expect(html).toContain('<span class="ff-badge">0:1</span>');
    expect(html).toContain('href="field-definitions.html#field--t--a"><code>src.a</code></a>');
  });

  it("builds a cross-linked site in which every link resolves", async () => {
    const site = buildDocumentation(await loadSpecification(["examples/book-inventory"]));
    const files = new Map(site.files.map((f) => [f.path, f.content]));
    expect([...files.keys()]).toEqual([
      "index.html",
      "field-definitions.html",
      "field-mappings.html",
      "program-specs.html",
      "book_inventory_flow.html",
    ]);
    const ids = new Map([...files].map(([path, html]) => [path, new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]));
    for (const [path, html] of files) {
      for (const [, href] of html.matchAll(/ href="([^"]+)"/g)) {
        const [file, anchor] = href!.split("#");
        const target = file || path;
        expect(files.has(target), `${path}: ${href}`).toBe(true);
        if (anchor) expect(ids.get(target)!.has(anchor), `${path}: ${href}`).toBe(true);
      }
    }
    expect(files.get("book_inventory_flow.html")).toContain('<a href="field-definitions.html">Field Definitions</a>');
  });

  it("is available from the CLI", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fieldflow-"));
    const out: string[] = [];
    const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(l) };
    expect(await main(["docs", "examples/book-order.yaml", "--output", dir, "--no-diagrams"], io)).toBe(0);
    expect((await readdir(dir)).sort()).toEqual(["field-definitions.html", "field-mappings.html", "index.html", "program-specs.html"]);
    expect(await readFile(join(dir, "index.html"), "utf8")).not.toContain("book_order_flow.html");
  });
});
