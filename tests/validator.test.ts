import { describe, expect, it } from "vitest";
import { parseSpecification } from "../src/parser/yaml.js";
import { findFieldCycles, validateSpecification } from "../src/validation/validator.js";
import { exampleSpec } from "./helpers.js";

const BASE = `
message_types:
  - id: t
    fields: [{ id: a }, { id: b }, { id: c }, { id: d }]
messages:
  - { id: m1, type: t }
  - { id: m2, type: t }
`;

function codes(yaml: string) {
  return validateSpecification(parseSpecification(yaml)).diagnostics.map((d) => `${d.severity}:${d.code}`);
}

function diagnostics(yaml: string) {
  return validateSpecification(parseSpecification(yaml)).diagnostics;
}

describe("validator", () => {
  it("accepts the DESIGN.md example", () => {
    const result = validateSpecification(exampleSpec());
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("detects duplicate ids, including messages vs programs", () => {
    const result = codes(`
message_types:
  - id: t
    fields: [{ id: a }, { id: a }]
  - id: t
messages:
  - { id: x, type: t }
programs:
  - id: x
    operations: [{ id: o, inputs: [x.a] }, { id: o, inputs: [x.a] }]
`);
    expect(result.filter((c) => c === "error:duplicate-id")).toHaveLength(4);
  });

  it("checks message type, message and field references", () => {
    const result = diagnostics(`${BASE}
  - { id: m3, type: missing_type }
programs:
  - id: p
    operations:
      - { id: o1, inputs: [nope.a], outputs: [m2.zzz] }
`);
    expect(result).toContainEqual(expect.objectContaining({ code: "unknown-message-type", target: "message:m3" }));
    expect(result).toContainEqual(
      expect.objectContaining({ code: "unknown-message", target: "program:p/operation:o1", message: expect.stringContaining('"nope.a"') }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({ code: "unknown-field", message: expect.stringContaining('unknown field "zzz"') }),
    );
  });

  it("checks group members, contiguity and overlap within one column", () => {
    const result = diagnostics(`
message_types:
  - id: t
    fields: [{ id: a }, { id: b }, { id: c }, { id: d }]
    groups:
      - { id: g1, column: x, fields: [a, c] }
      - { id: g2, column: x, fields: [c, d] }
      - { id: g3, column: y, fields: [a, b, c, d] }
      - { id: g4, column: y, fields: [ghost] }
programs:
  - id: p
    operations: [{ id: o1, inputs: [] , outputs: [] }]
    groups:
      - { id: og, column: f, operations: [o1, o2] }
`);
    const byCode = (code: string) => result.filter((d) => d.code === code);
    expect(byCode("non-contiguous-group")[0]).toMatchObject({ target: "message_type:t/group:g1", message: expect.stringContaining('"b"') });
    expect(byCode("overlapping-group")[0]).toMatchObject({ target: "message_type:t/group:g2", message: expect.stringContaining('"c" already belongs to group "g1"') });
    expect(byCode("unknown-group-member").map((d) => d.target)).toEqual(["message_type:t/group:g4", "program:p/group:og"]);
    // Groups in different columns may overlap freely.
    expect(result.some((d) => d.target.endsWith("group:g3"))).toBe(false);
    expect(byCode("empty-operation")[0]!.target).toBe("program:p/operation:o1");
  });

  it("checks diagram placements and that connected messages are shown", () => {
    const result = diagnostics(`${BASE}
programs:
  - id: p
    operations: [{ id: o, inputs: [m1.a], outputs: [m2.a] }]
diagrams:
  - id: d
    placements:
      - { ref: m1, row: 0, column: 0 }
      - { ref: p, row: 0, column: 0 }
      - { ref: p, row: 0, column: 1 }
      - { ref: ghost, row: 1, column: 1 }
`);
    const codesOf = result.map((d) => d.code);
    expect(codesOf).toContain("overlapping-placement");
    expect(codesOf).toContain("duplicate-placement");
    expect(codesOf).toContain("unknown-placement");
    expect(result).toContainEqual(
      expect.objectContaining({ code: "missing-connection-target", message: expect.stringContaining('"m2"') }),
    );
  });

  it("warns about fields written by several operations", () => {
    const result = diagnostics(`${BASE}
programs:
  - id: p
    operations:
      - { id: o1, inputs: [m1.a], outputs: [m2.a] }
  - id: q
    operations:
      - { id: o2, inputs: [m1.b], outputs: [m2.a] }
`);
    expect(result).toEqual([
      expect.objectContaining({ severity: "warning", code: "multiple-writers", target: "field:m2.a", message: expect.stringContaining("p.o1, q.o2") }),
    ]);
  });

  it("warns about (but allows) data flow cycles", () => {
    const yaml = `${BASE}
programs:
  - id: p
    operations:
      - { id: o1, inputs: [m1.a], outputs: [m2.a] }
      - { id: o2, inputs: [m2.a], outputs: [m1.a] }
      - { id: o3, inputs: [m1.c], outputs: [m1.c] }
`;
    const result = validateSpecification(parseSpecification(yaml));
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.message)).toEqual([
      "data flow cycle: m1.a -> m2.a -> m1.a",
      "data flow cycle: m1.c -> m1.c",
    ]);
    expect(findFieldCycles(parseSpecification(BASE))).toEqual([]);
  });
});
