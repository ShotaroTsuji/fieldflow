import { formatFieldRef, type FieldRef, type GroupColumn, type Specification } from "../domain/model.js";
import { Resolver } from "./resolver.js";

export type Severity = "error" | "warning";

export interface Diagnostic {
  severity: Severity;
  code: string;
  /** Path-like id of the offending element, e.g. `program:normalizer/operation:copy_pan`. */
  target: string;
  message: string;
}

export interface ValidationResult {
  diagnostics: Diagnostic[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
  ok: boolean;
}

export function formatDiagnostic(d: Diagnostic): string {
  return `${d.severity} [${d.code}] ${d.target}: ${d.message}`;
}

interface GroupLike {
  id: string;
  column: string;
  members: string[];
}

export function validateSpecification(spec: Specification): ValidationResult {
  const diagnostics: Diagnostic[] = [];
  const error = (code: string, target: string, message: string) =>
    diagnostics.push({ severity: "error", code, target, message });
  const warning = (code: string, target: string, message: string) =>
    diagnostics.push({ severity: "warning", code, target, message });

  const resolver = new Resolver(spec);

  // --- id uniqueness ------------------------------------------------------
  const checkUnique = (ids: string[], target: (id: string) => string, what: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) error("duplicate-id", target(id), `duplicate ${what} id "${id}"`);
      seen.add(id);
    }
  };
  checkUnique(spec.messageTypes.map((t) => t.id), (id) => `message_type:${id}`, "message type");
  checkUnique(spec.diagrams.map((d) => d.id), (id) => `diagram:${id}`, "diagram");
  // Messages and programs share one namespace: both become tables referenced from placements.
  checkUnique(
    [...spec.messages.map((m) => m.id), ...spec.programs.map((p) => p.id)],
    (id) => (resolver.messages.has(id) ? `message:${id}` : `program:${id}`),
    "message / program",
  );

  // --- message types, fields and field groups -------------------------------
  for (const type of spec.messageTypes) {
    const target = `message_type:${type.id}`;
    checkUnique(type.fields.map((f) => f.id), (id) => `${target}/field:${id}`, "field");
    checkUnique(type.groups.map((g) => g.id), (id) => `${target}/group:${id}`, "field group");
    const fieldOrder = resolver.fieldIndex(type);
    validateGroups(
      type.groups.map((g) => ({ id: g.id, column: g.column, members: g.fields })),
      type.groupColumns,
      fieldOrder,
      target,
      "field",
      error,
    );
  }

  // --- messages ------------------------------------------------------------
  for (const message of spec.messages) {
    if (!resolver.messageTypes.has(message.type)) {
      error("unknown-message-type", `message:${message.id}`, `refers to unknown message type "${message.type}"`);
    }
  }

  // --- programs, operations and operation groups ----------------------------
  const writers = new Map<string, string[]>();
  for (const program of spec.programs) {
    const target = `program:${program.id}`;
    checkUnique(program.operations.map((o) => o.id), (id) => `${target}/operation:${id}`, "operation");
    checkUnique(program.groups.map((g) => g.id), (id) => `${target}/group:${id}`, "operation group");
    const operationOrder = new Map<string, number>();
    program.operations.forEach((o, i) => {
      if (!operationOrder.has(o.id)) operationOrder.set(o.id, i);
    });
    validateGroups(
      program.groups.map((g) => ({ id: g.id, column: g.column, members: g.operations })),
      program.groupColumns,
      operationOrder,
      target,
      "operation",
      error,
    );

    for (const operation of program.operations) {
      const opTarget = `${target}/operation:${operation.id}`;
      if (operation.inputs.length === 0 && operation.outputs.length === 0) {
        error("empty-operation", opTarget, "operation has neither inputs nor outputs");
      }
      const checkRefs = (refs: FieldRef[], role: "input" | "output") => {
        const seen = new Set<string>();
        for (const ref of refs) {
          const text = formatFieldRef(ref);
          if (seen.has(text)) error("duplicate-ref", opTarget, `${role} "${text}" is listed more than once`);
          seen.add(text);
          checkFieldRef(ref, role, opTarget);
          if (role === "output") writers.set(text, [...(writers.get(text) ?? []), `${program.id}.${operation.id}`]);
        }
      };
      checkRefs(operation.inputs, "input");
      checkRefs(operation.outputs, "output");
    }
  }

  function checkFieldRef(ref: FieldRef, role: string, target: string): void {
    const text = formatFieldRef(ref);
    const message = resolver.messages.get(ref.message);
    if (!message) {
      error("unknown-message", target, `${role} "${text}" refers to unknown message "${ref.message}"`);
      return;
    }
    const type = resolver.messageTypeOf(message);
    if (!type) return; // reported on the message itself
    if (!resolver.fieldIndex(type).has(ref.field)) {
      error(
        "unknown-field",
        target,
        `${role} "${text}" refers to unknown field "${ref.field}" (message type "${type.id}")`,
      );
    }
  }

  for (const [field, ops] of writers) {
    if (ops.length > 1) {
      warning("multiple-writers", `field:${field}`, `written by ${ops.length} operations: ${ops.join(", ")}`);
    }
  }

  // --- diagrams ------------------------------------------------------------
  for (const diagram of spec.diagrams) {
    const target = `diagram:${diagram.id}`;
    const placedRefs = new Set<string>();
    const cells = new Map<string, string>();
    for (const placement of diagram.placements) {
      if (!resolver.tableTarget(placement.ref)) {
        error("unknown-placement", target, `placement refers to unknown message or program "${placement.ref}"`);
      }
      if (placedRefs.has(placement.ref)) {
        error("duplicate-placement", target, `"${placement.ref}" is placed more than once`);
      }
      placedRefs.add(placement.ref);
      const cell = `${placement.row},${placement.column}`;
      const occupant = cells.get(cell);
      if (occupant !== undefined) {
        error(
          "overlapping-placement",
          target,
          `"${placement.ref}" and "${occupant}" are both placed at row ${placement.row}, column ${placement.column}`,
        );
      } else {
        cells.set(cell, placement.ref);
      }
    }
    // Every message a placed program reads or writes must be on the diagram too.
    for (const ref of placedRefs) {
      const program = resolver.programs.get(ref);
      if (!program) continue;
      const missing = new Set<string>();
      for (const operation of program.operations) {
        for (const fieldRef of [...operation.inputs, ...operation.outputs]) {
          if (resolver.messages.has(fieldRef.message) && !placedRefs.has(fieldRef.message)) {
            missing.add(fieldRef.message);
          }
        }
      }
      for (const message of missing) {
        error(
          "missing-connection-target",
          target,
          `program "${program.id}" uses message "${message}", which is not placed on the diagram`,
        );
      }
    }
  }

  // --- data flow cycles ----------------------------------------------------
  for (const cycle of findFieldCycles(spec)) {
    warning("cycle", `field:${cycle[0]}`, `data flow cycle: ${[...cycle, cycle[0]].join(" -> ")}`);
  }

  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");
  return { diagnostics, errors, warnings, ok: errors.length === 0 };
}

function validateGroups(
  groups: GroupLike[],
  declaredColumns: GroupColumn[],
  memberOrder: Map<string, number>,
  ownerTarget: string,
  memberKind: string,
  error: (code: string, target: string, message: string) => void,
): void {
  const declared = new Set(declaredColumns.map((c) => c.id));
  if (declaredColumns.length > 0) {
    for (const group of groups) {
      if (!declared.has(group.column)) {
        error(
          "unknown-group-column",
          `${ownerTarget}/group:${group.id}`,
          `group column "${group.column}" is not listed in group_columns`,
        );
      }
    }
  }

  const owners = new Map<string, Map<string, string>>(); // column -> member -> group id
  for (const group of groups) {
    const target = `${ownerTarget}/group:${group.id}`;
    if (group.members.length === 0) {
      error("empty-group", target, `group has no ${memberKind}s`);
      continue;
    }
    const positions: number[] = [];
    const seen = new Set<string>();
    for (const member of group.members) {
      if (seen.has(member)) {
        error("duplicate-group-member", target, `${memberKind} "${member}" is listed more than once`);
        continue;
      }
      seen.add(member);
      const position = memberOrder.get(member);
      if (position === undefined) {
        error("unknown-group-member", target, `unknown ${memberKind} "${member}"`);
        continue;
      }
      positions.push(position);

      const columnOwners = owners.get(group.column) ?? new Map<string, string>();
      owners.set(group.column, columnOwners);
      const other = columnOwners.get(member);
      if (other !== undefined) {
        error(
          "overlapping-group",
          target,
          `${memberKind} "${member}" already belongs to group "${other}" in column "${group.column}"`,
        );
      } else {
        columnOwners.set(member, group.id);
      }
    }
    positions.sort((a, b) => a - b);
    const first = positions[0];
    const last = positions[positions.length - 1];
    if (first !== undefined && last !== undefined && last - first + 1 !== positions.length) {
      const memberAt = [...memberOrder].filter(([, i]) => i > first && i < last && !positions.includes(i));
      error(
        "non-contiguous-group",
        target,
        `${memberKind}s must be contiguous; ${memberAt.map(([id]) => `"${id}"`).join(", ")} break the group`,
      );
    }
  }
}

/**
 * Field-level data flow cycles (input field -> output field via an operation).
 * Returns each strongly connected component that contains a cycle, in a deterministic order.
 */
export function findFieldCycles(spec: Specification): string[][] {
  const graph = new Map<string, string[]>();
  const addNode = (n: string) => {
    if (!graph.has(n)) graph.set(n, []);
  };
  for (const program of spec.programs) {
    for (const op of program.operations) {
      for (const input of op.inputs) {
        const from = formatFieldRef(input);
        addNode(from);
        for (const output of op.outputs) {
          const to = formatFieldRef(output);
          addNode(to);
          graph.get(from)!.push(to);
        }
      }
      for (const output of op.outputs) addNode(formatFieldRef(output));
    }
  }

  // Tarjan's SCC, iterative to survive large specifications.
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  for (const root of graph.keys()) {
    if (index.has(root)) continue;
    const work: Array<{ node: string; next: number }> = [{ node: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const successors = graph.get(frame.node)!;
      if (frame.next < successors.length) {
        const succ = successors[frame.next++]!;
        if (!index.has(succ)) {
          index.set(succ, counter);
          low.set(succ, counter++);
          stack.push(succ);
          onStack.add(succ);
          work.push({ node: succ, next: 0 });
        } else if (onStack.has(succ)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(succ)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      if (low.get(frame.node) === index.get(frame.node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        const selfLoop = component.length === 1 && successors.includes(frame.node);
        if (component.length > 1 || selfLoop) components.push(component.reverse());
      }
    }
  }
  return components;
}
