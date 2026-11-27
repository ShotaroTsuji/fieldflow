import { describe, expect, it } from "vitest";
import { compileDiagram } from "../src/compiler/compiler.js";
import type { Table } from "../src/diagram/model.js";
import { loadSpecification, parseSpecification } from "../src/parser/yaml.js";
import { exampleSpec } from "./helpers.js";

/** Column id -> [text, rowSpan] per row, for compact assertions. */
function columnCells(table: Table, columnId: string) {
  return table.rows.map((row) => {
    const cell = row.cells.find((c) => c.columnId === columnId);
    return cell ? [cell.text, cell.rowSpan ?? 1] : null;
  });
}

const CARDINALITY_SPEC = `
message_types:
  - id: t
    fields: [{ id: a }, { id: b }, { id: c }, { id: d }]
messages:
  - { id: in, type: t }
  - { id: out, type: t }
programs:
  - id: p
    operations:
      - { id: one_to_one, inputs: [in.a], outputs: [out.a] }
      - { id: n_to_one, inputs: [in.a, in.b], outputs: [out.b] }
      - { id: one_to_n, inputs: [in.c], outputs: [out.c, out.d] }
      - { id: n_to_m, inputs: [in.a, in.b], outputs: [out.c, out.d] }
      - { id: constant, outputs: [out.a] }
      - { id: discard, inputs: [in.d] }
diagrams:
  - id: d
    placements:
      - { ref: in, row: 0, column: 0 }
      - { ref: p, row: 0, column: 1 }
      - { ref: out, row: 0, column: 2 }
`;

describe("model compiler", () => {
  const diagram = compileDiagram(exampleSpec(), "book_order_flow");
  const table = (id: string) => diagram.tables.find((t) => t.id === id)!;

  it("turns messages and programs into tables, fields and operations into rows", () => {
    expect(diagram.tables.map((t) => [t.id, t.kind])).toEqual([
      ["web_order", "message"],
      ["order_intake", "program"],
      ["order", "message"],
      ["stock_requester", "program"],
      ["reservation_request", "message"],
      ["payment_requester", "program"],
      ["payment_request", "message"],
      ["mail_composer", "program"],
      ["confirmation_mail", "message"],
    ]);
    expect(table("web_order").rows).toHaveLength(15);
    expect(table("web_order").rows.slice(0, 3).map((r) => r.id)).toEqual(["request_id", "ordered_at", "member_id"]);
    expect(table("order_intake").rows.slice(0, 3).map((r) => r.id)).toEqual(["issue_order_id", "check_duplicate", "copy_member"]);
    expect(table("web_order").ports).toContainEqual({ id: "web_order/isbn/R", rowId: "isbn", side: "right" });
    expect(table("web_order").ports).toHaveLength(30);
  });

  it("converts FieldGroups into rowspans", () => {
    const request = table("web_order");
    expect(request.columns.map((c) => c.id)).toEqual([
      "group:category",
      "field_id",
      "field_name",
      "type",
      "length",
      "required",
      "description",
    ]);
    expect(request.columns[0]).toMatchObject({ title: "Category", role: "group" });
    expect(columnCells(request, "group:category")).toEqual([
      ["Request", 2],
      null,
      ["Member", 2],
      null,
      ["Order line", 4],
      null,
      null,
      null,
      ["Ship to", 5],
      null,
      null,
      null,
      null,
      ["Payment", 2],
      null,
    ]);
  });

  it("converts OperationGroups into rowspans", () => {
    const intake = table("order_intake");
    expect(intake.columns[0]).toMatchObject({ id: "group:function", title: "Function", role: "group" });
    expect(columnCells(intake, "group:function")).toEqual([
      ["acceptRequest()", 5],
      null,
      null,
      null,
      null,
      ["calculateAmount()", 4],
      null,
      null,
      null,
      ["buildDelivery()", 3],
      null,
      null,
    ]);
    // Programs without groups have no group column.
    expect(table("stock_requester").columns.some((c) => c.role === "group")).toBe(false);
  });

  it("generates multiple independent group columns, with empty cells for ungrouped rows", () => {
    const spec = parseSpecification(`
message_types:
  - id: t
    group_columns: [{ id: section, name: Section }, { id: category }]
    fields: [{ id: a }, { id: b }, { id: c }, { id: d }, { id: e }]
    groups:
      - { id: x, name: X, column: category, fields: [b, c] }
      - { id: h, name: Header, column: section, fields: [a, b] }
      - { id: bd, name: Body, column: section, fields: [c, d, e] }
messages: [{ id: m, type: t }]
diagrams: [{ id: d, placements: [{ ref: m, row: 0, column: 0 }] }]
`);
    const t = compileDiagram(spec, "d").tables[0]!;
    expect(t.columns.slice(0, 2).map((c) => [c.id, c.title])).toEqual([
      ["group:section", "Section"],
      ["group:category", "category"],
    ]);
    expect(columnCells(t, "group:section")).toEqual([["Header", 2], null, ["Body", 3], null, null]);
    expect(columnCells(t, "group:category")).toEqual([["", 1], ["X", 2], null, ["", 1], ["", 1]]);
  });

  it("creates one edge per input and per output for every cardinality", () => {
    const d = compileDiagram(parseSpecification(CARDINALITY_SPEC), "d");
    const edgesOf = (op: string) => d.edges.filter((e) => e.id.startsWith(`p.${op}`)).map((e) => `${e.kind}:${e.source}->${e.target}`);
    expect(edgesOf("one_to_one")).toEqual(["input:in/a/R->p/one_to_one/L", "output:p/one_to_one/R->out/a/L"]);
    expect(edgesOf("n_to_one")).toEqual([
      "input:in/a/R->p/n_to_one/L",
      "input:in/b/R->p/n_to_one/L",
      "output:p/n_to_one/R->out/b/L",
    ]);
    expect(edgesOf("one_to_n")).toEqual([
      "input:in/c/R->p/one_to_n/L",
      "output:p/one_to_n/R->out/c/L",
      "output:p/one_to_n/R->out/d/L",
    ]);
    expect(edgesOf("n_to_m")).toHaveLength(4);
    expect(edgesOf("constant")).toEqual(["output:p/constant/R->out/a/L"]);
    expect(edgesOf("discard")).toEqual(["input:in/d/R->p/discard/L"]);
    expect(new Set(d.edges.map((e) => e.id)).size).toBe(d.edges.length);
  });

  it("lets several programs read the same message", () => {
    const readers = diagram.edges.filter((e) => e.source === "order/order_id/R").map((e) => e.target);
    expect(readers).toEqual([
      "stock_requester/copy_order_item/L",
      "payment_requester/copy_order_id/L",
      "mail_composer/build_subject/L",
    ]);
  });

  it("chains multi-stage transformations through intermediate messages", () => {
    // web_order -> order_intake -> order -> stock_requester -> reservation_request -> mail_composer
    const intoReservation = diagram.edges.filter((e) => e.target.startsWith("reservation_request/"));
    const outOfReservation = diagram.edges.filter((e) => e.source.startsWith("reservation_request/"));
    expect(new Set(intoReservation.map((e) => e.source.split("/")[0]))).toEqual(new Set(["stock_requester"]));
    expect(outOfReservation.map((e) => e.target)).toEqual(["mail_composer/estimate_delivery/L"]);
    // An operation can read a field its own program wrote.
    expect(diagram.edges.map((e) => `${e.source}->${e.target}`)).toContain("order/subtotal/R->order_intake/apply_coupon/L");
  });

  it("reuses one MessageType for several messages", async () => {
    const spec = await loadSpecification([new URL("../examples/book-inventory", import.meta.url).pathname]);
    const d = compileDiagram(spec, "book_inventory_flow");
    const current = d.tables.find((t) => t.id === "current_stock")!;
    const updated = d.tables.find((t) => t.id === "updated_stock")!;
    expect(current.rows.map((r) => r.id)).toEqual(updated.rows.map((r) => r.id));
    expect(current.subtitle).toContain("stock_snapshot");
    expect(updated.subtitle).toContain("stock_snapshot");
    // ...but they are distinct nodes in the flow.
    expect(d.edges.some((e) => e.source === "current_stock/on_hand/R" && e.target === "stock_updater/add_on_hand/L")).toBe(true);
    expect(d.edges.some((e) => e.source === "stock_updater/add_on_hand/R" && e.target === "updated_stock/on_hand/L")).toBe(true);
  });

  it("applies column width overrides", () => {
    const spec = parseSpecification(`${CARDINALITY_SPEC}
    layout:
      column_widths: { description: 333, logic: 99 }
`);
    const d = compileDiagram(spec, "d");
    expect(d.tables[0]!.columns.find((c) => c.id === "description")!.width).toBe(333);
    expect(d.tables[1]!.columns.find((c) => c.id === "logic")!.width).toBe(99);
  });
});
