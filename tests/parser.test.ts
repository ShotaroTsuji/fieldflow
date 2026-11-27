import { describe, expect, it } from "vitest";
import { mergeSpecifications, parseSpecification, SpecParseError } from "../src/parser/yaml.js";
import { exampleSpec } from "./helpers.js";

describe("YAML parser", () => {
  it("parses the book order sample", () => {
    const spec = exampleSpec();
    expect(spec.messageTypes.map((t) => t.id)).toEqual([
      "web_order_request",
      "order",
      "stock_reservation_request",
      "payment_authorization_request",
      "order_confirmation_mail",
    ]);
    const request = spec.messageTypes[0]!;
    expect(request.fields.slice(0, 4).map((f) => f.id)).toEqual(["request_id", "ordered_at", "member_id", "email"]);
    expect(request.fields[0]).toMatchObject({ id: "request_id", type: "string", length: "36", required: true, attributes: { json_path: "$.requestId" } });
    expect(request.groups[0]).toEqual({ id: "request", name: "Request", column: "category", fields: ["request_id", "ordered_at"] });
    expect(request.groupColumns).toEqual([{ id: "category", name: "Category" }]);
    expect(spec.messages.find((m) => m.id === "order")).toEqual({ id: "order", type: "order", name: "Order" });

    const intake = spec.programs.find((p) => p.id === "order_intake")!;
    expect(intake.operations[5]).toMatchObject({
      id: "calc_subtotal",
      name: "Calculate subtotal",
      inputs: [
        { message: "web_order", field: "list_price" },
        { message: "web_order", field: "quantity" },
      ],
      outputs: [{ message: "order", field: "subtotal" }],
      expression: "list_price * quantity",
    });
    expect(intake.groups[1]).toMatchObject({
      column: "function",
      operations: ["calc_subtotal", "apply_coupon", "calc_shipping_fee", "calc_total"],
    });

    const diagram = spec.diagrams[0]!;
    expect(diagram.layout).toEqual({
      columnGap: 120,
      rowGap: 80,
      columnWidths: { description: 180, operation_description: 160, logic: 220, function: 130 },
    });
    expect(diagram.placements).toContainEqual({ ref: "mail_composer", row: 2, column: 3 });
  });

  it("reads optional field properties and keeps unknown keys as attributes", () => {
    const spec = parseSpecification(`
message_types:
  - id: t
    fields:
      - { id: a, name: A, type: N4, length: 4, required: true, description: d, encoding: BCD }
      - { id: b, required: optional }
`);
    expect(spec.messageTypes[0]!.fields).toEqual([
      { id: "a", name: "A", type: "N4", length: "4", required: true, description: "d", attributes: { encoding: "BCD" } },
      { id: "b", required: false, attributes: {} },
    ]);
  });

  it("defaults the group column and accepts object-form field references", () => {
    const spec = parseSpecification(`
message_types:
  - id: t
    fields: [{ id: a }]
    groups: [{ id: g, fields: [a] }]
programs:
  - id: p
    operations:
      - id: o
        inputs: [{ message: m, field: a }]
`);
    expect(spec.messageTypes[0]!.groups[0]!.column).toBe("group");
    expect(spec.programs[0]!.operations[0]!.inputs).toEqual([{ message: "m", field: "a" }]);
  });

  it("reports structural problems with their location", () => {
    let error: unknown;
    try {
      parseSpecification(
        `
message_types:
  - name: no id
messages:
  - id: m
programs:
  - id: p
    operations:
      - id: o
        inputs: [not_a_reference]
diagrams:
  - id: d
    placements:
      - { ref: m, row: -1, column: 0 }
`,
        "spec.yaml",
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(SpecParseError);
    const issues = (error as SpecParseError).issues;
    expect(issues).toContain("spec.yaml: message_types[0].id: missing or empty id");
    expect(issues).toContain("spec.yaml: messages[0].type: missing message type");
    expect(issues.some((i) => i.includes("programs[0].operations[0].inputs[0]") && i.includes("<message>.<field>"))).toBe(true);
    expect(issues.some((i) => i.includes("diagrams[0].placements[0].row: must be >= 0"))).toBe(true);
  });

  it("reports YAML syntax errors", () => {
    expect(() => parseSpecification("a: [", "broken.yaml")).toThrow(SpecParseError);
  });

  it("merges several specifications", () => {
    const a = parseSpecification("message_types: [{ id: t, fields: [{ id: f }] }]");
    const b = parseSpecification("messages: [{ id: m, type: t }]");
    const merged = mergeSpecifications([a, b]);
    expect(merged.messageTypes).toHaveLength(1);
    expect(merged.messages).toHaveLength(1);
  });
});
