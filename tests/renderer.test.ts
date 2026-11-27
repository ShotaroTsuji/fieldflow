import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { loadSpecification, parseSpecification } from "../src/parser/yaml.js";
import { renderDiagram, ValidationFailedError } from "../src/pipeline.js";
import { escapeHtml } from "../src/renderer/escape.js";
import { exampleSpec } from "./helpers.js";

describe("HTML renderer", () => {
  const { html } = renderDiagram(exampleSpec(), "book_order_flow");

  it("produces a self-contained page with tables and an SVG overlay", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<div class="diagram"');
    expect(html).toContain('<div class="tables">');
    expect(html).toContain('<svg class="connections"');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html.match(/<section class="ff-table/g)).toHaveLength(9);
    // order_intake 33 + stock_requester 9 + payment_requester 8 + mail_composer 11
    expect(html.match(/<path class="ff-edge/g)).toHaveLength(61);
    expect(html).toContain('marker-end="url(#ff-arrow-input)"');
  });

  it("renders merged group cells with rowspan and pinned heights", () => {
    expect(html).toMatch(/<td rowspan="2" class="ff-group"><div class="ff-c" style="height:\d+px">Member<\/div><\/td>/);
    expect(html).toMatch(/<td rowspan="4" class="ff-group[^"]*"><div class="ff-c" style="height:\d+px">calculateAmount\(\)<\/div>/);
  });

  it("sizes the SVG to the whole diagram", () => {
    const [, width, height] = html.match(/<div class="diagram" style="width:(\d+)px;height:(\d+)px">/)!;
    expect(html).toContain(`viewBox="0 0 ${width} ${height}"`);
  });

  it("escapes every string from the specification", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    const spec = parseSpecification(`
message_types:
  - id: t
    name: "<b>Type</b>"
    fields: [{ id: a, name: "<img src=x onerror=alert(1)>", description: "a & b \\"quoted\\"" }]
    groups: [{ id: g, name: "<script>", fields: [a] }]
messages: [{ id: m, name: "<i>msg</i>", type: t }]
programs:
  - id: p
    name: "P & Q"
    operations: [{ id: o, inputs: [m.a], expression: "x < 1 && y > 2" }]
diagrams:
  - id: d
    name: "</title><script>alert(1)</script>"
    placements: [{ ref: m, row: 0, column: 0 }, { ref: p, row: 0, column: 1 }]
`);
    const out = renderDiagram(spec, "d").html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>Type");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(out).toContain("a &amp; b &quot;quoted&quot;");
    expect(out).toContain("x &lt; 1 &amp;&amp; y &gt; 2");
    expect(out).toContain("<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>");
  });

  it("is deterministic", () => {
    expect(renderDiagram(exampleSpec(), "book_order_flow").html).toBe(html);
  });

  it("refuses to render an invalid specification", () => {
    const spec = parseSpecification(`messages: [{ id: m, type: missing }]\ndiagrams: [{ id: d }]`);
    expect(() => renderDiagram(spec, "d")).toThrow(ValidationFailedError);
  });

  it("renders the split sample and the 100+ field sample", async () => {
    const split = await loadSpecification([new URL("../examples/book-inventory", import.meta.url).pathname]);
    expect(renderDiagram(split, "book_inventory_flow").routing.unrouted).toEqual([]);

    const large = renderDiagram(exampleSpec("large-message.yaml"), "large_message");
    expect(large.html.match(/<tr id="src--f\d+"/g)).toHaveLength(120);
    expect(large.routing.unrouted).toEqual([]);
  }, 15_000);
});

describe("CLI", () => {
  function capture() {
    const out: string[] = [];
    const err: string[] = [];
    return { io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, out, err };
  }

  it("validates a specification", async () => {
    const { io, out } = capture();
    expect(await main(["validate", "examples/book-order.yaml"], io)).toBe(0);
    expect(out.at(-1)).toBe("OK: 0 error(s), 0 warning(s)");
  });

  it("reports validation errors with ids and exits with 1", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fieldflow-"));
    const file = join(dir, "bad.yaml");
    await import("node:fs/promises").then((fs) =>
      fs.writeFile(file, "messages: [{ id: m, type: nope }]\n"),
    );
    const { io, err } = capture();
    expect(await main(["validate", file], io)).toBe(1);
    expect(err[0]).toBe('error [unknown-message-type] message:m: refers to unknown message type "nope"');
  });

  it("renders a diagram to the given file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fieldflow-"));
    const output = join(dir, "nested", "auth.html");
    const { io, out } = capture();
    expect(await main(["render", "examples/book-order.yaml", "--diagram", "book_order_flow", "--output", output], io)).toBe(0);
    expect(out).toContain(`wrote ${output}`);
    expect(await readFile(output, "utf8")).toContain("Book Order Data Flow");
  });

  it("prints usage for unknown commands", async () => {
    const { io, err } = capture();
    expect(await main(["explode"], io)).toBe(2);
    expect(err.join("\n")).toContain("Usage:");
  });
});
