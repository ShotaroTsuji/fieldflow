import { readFile, readdir, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { parse as parseYaml, YAMLParseError } from "yaml";
import {
  DEFAULT_GROUP_COLUMN,
  type DiagramSpec,
  type Field,
  type FieldGroup,
  type FieldRef,
  type GroupColumn,
  type Message,
  type MessageType,
  type Operation,
  type OperationGroup,
  type PlacementSpec,
  type Program,
  type Specification,
} from "../domain/model.js";

/** Structural problems in the YAML (wrong types, missing ids, ...). */
export class SpecParseError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid specification:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "SpecParseError";
  }
}

type Obj = Record<string, unknown>;

const FIELD_KEYS = new Set(["id", "name", "type", "length", "required", "description"]);

class Reader {
  readonly issues: string[] = [];

  constructor(private readonly source: string) {}

  issue(path: string, message: string): void {
    this.issues.push(`${this.source}: ${path}: ${message}`);
  }

  object(value: unknown, path: string): Obj | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "object" || Array.isArray(value)) {
      this.issue(path, "expected a mapping");
      return undefined;
    }
    return value as Obj;
  }

  list(value: unknown, path: string): unknown[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      this.issue(path, "expected a list");
      return [];
    }
    return value;
  }

  id(obj: Obj, path: string): string | undefined {
    const value = obj["id"];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (typeof value === "number") return String(value);
    this.issue(`${path}.id`, "missing or empty id");
    return undefined;
  }

  /** Optional scalar rendered as text; numbers are accepted and stringified. */
  text(obj: Obj, key: string, path: string): string | undefined {
    const value = obj[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    this.issue(`${path}.${key}`, "expected a string");
    return undefined;
  }

  bool(obj: Obj, key: string, path: string): boolean | undefined {
    const value = obj[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value === "boolean") return value;
    if (value === "required") return true;
    if (value === "optional") return false;
    this.issue(`${path}.${key}`, "expected true / false");
    return undefined;
  }

  number(obj: Obj, key: string, path: string, opts: { integer?: boolean; min?: number } = {}): number | undefined {
    const value = obj[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.issue(`${path}.${key}`, "expected a number");
      return undefined;
    }
    if (opts.integer && !Number.isInteger(value)) {
      this.issue(`${path}.${key}`, "expected an integer");
      return undefined;
    }
    if (opts.min !== undefined && value < opts.min) {
      this.issue(`${path}.${key}`, `must be >= ${opts.min}`);
      return undefined;
    }
    return value;
  }

  idList(obj: Obj, key: string, path: string): string[] {
    return this.list(obj[key], `${path}.${key}`).flatMap((item, i) => {
      if (typeof item === "string" && item.trim() !== "") return [item.trim()];
      if (typeof item === "number") return [String(item)];
      this.issue(`${path}.${key}[${i}]`, "expected an id");
      return [];
    });
  }

  fieldRefs(obj: Obj, key: string, path: string): FieldRef[] {
    return this.list(obj[key], `${path}.${key}`).flatMap((item, i) => {
      const itemPath = `${path}.${key}[${i}]`;
      if (typeof item === "string") {
        const dot = item.indexOf(".");
        if (dot > 0 && dot < item.length - 1) {
          return [{ message: item.slice(0, dot).trim(), field: item.slice(dot + 1).trim() }];
        }
        this.issue(itemPath, `"${item}" must be written as <message>.<field>`);
        return [];
      }
      const ref = this.object(item, itemPath);
      if (ref && typeof ref["message"] === "string" && typeof ref["field"] === "string") {
        return [{ message: ref["message"], field: ref["field"] }];
      }
      this.issue(itemPath, "expected <message>.<field> or { message, field }");
      return [];
    });
  }
}

function assign<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) target[key] = value;
}

function readGroupColumns(r: Reader, obj: Obj, path: string): GroupColumn[] {
  return r.list(obj["group_columns"], `${path}.group_columns`).flatMap((item, i) => {
    const itemPath = `${path}.group_columns[${i}]`;
    if (typeof item === "string") return [{ id: item }];
    const o = r.object(item, itemPath);
    const id = o && r.id(o, itemPath);
    if (!o || !id) return [];
    const column: GroupColumn = { id };
    assign(column, "name", r.text(o, "name", itemPath));
    return [column];
  });
}

function readField(r: Reader, value: unknown, path: string): Field | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const attributes: Record<string, unknown> = {};
  for (const [key, attr] of Object.entries(o)) {
    if (!FIELD_KEYS.has(key)) attributes[key] = attr;
  }
  const field: Field = { id, attributes };
  assign(field, "name", r.text(o, "name", path));
  assign(field, "type", r.text(o, "type", path));
  assign(field, "length", r.text(o, "length", path));
  assign(field, "required", r.bool(o, "required", path));
  assign(field, "description", r.text(o, "description", path));
  return field;
}

interface GroupBase {
  id: string;
  name?: string;
  description?: string;
  column: string;
}

function readGroup(r: Reader, value: unknown, path: string, memberKey: string): [GroupBase, string[]] | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const group: GroupBase = { id, column: r.text(o, "column", path) ?? DEFAULT_GROUP_COLUMN };
  assign(group, "name", r.text(o, "name", path));
  assign(group, "description", r.text(o, "description", path));
  return [group, r.idList(o, memberKey, path)];
}

function readFieldGroup(r: Reader, value: unknown, path: string): FieldGroup | undefined {
  const read = readGroup(r, value, path, "fields");
  return read && { ...read[0], fields: read[1] };
}

function readOperationGroup(r: Reader, value: unknown, path: string): OperationGroup | undefined {
  const read = readGroup(r, value, path, "operations");
  return read && { ...read[0], operations: read[1] };
}

function readMessageType(r: Reader, value: unknown, path: string): MessageType | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const messageType: MessageType = {
    id,
    fields: r
      .list(o["fields"], `${path}.fields`)
      .flatMap((f, i) => readField(r, f, `${path}.fields[${i}]`) ?? []),
    groups: r
      .list(o["groups"], `${path}.groups`)
      .flatMap((g, i) => readFieldGroup(r, g, `${path}.groups[${i}]`) ?? []),
    groupColumns: readGroupColumns(r, o, path),
  };
  assign(messageType, "name", r.text(o, "name", path));
  assign(messageType, "description", r.text(o, "description", path));
  return messageType;
}

function readMessage(r: Reader, value: unknown, path: string): Message | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const type = r.text(o, "type", path);
  if (!type) {
    r.issue(`${path}.type`, "missing message type");
    return undefined;
  }
  const message: Message = { id, type };
  assign(message, "name", r.text(o, "name", path));
  assign(message, "description", r.text(o, "description", path));
  return message;
}

function readOperation(r: Reader, value: unknown, path: string): Operation | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const operation: Operation = {
    id,
    inputs: r.fieldRefs(o, "inputs", path),
    outputs: r.fieldRefs(o, "outputs", path),
  };
  assign(operation, "name", r.text(o, "name", path));
  assign(operation, "description", r.text(o, "description", path));
  assign(operation, "expression", r.text(o, "expression", path));
  assign(operation, "condition", r.text(o, "condition", path));
  return operation;
}

function readProgram(r: Reader, value: unknown, path: string): Program | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;
  const program: Program = {
    id,
    operations: r
      .list(o["operations"], `${path}.operations`)
      .flatMap((op, i) => readOperation(r, op, `${path}.operations[${i}]`) ?? []),
    groups: r
      .list(o["groups"], `${path}.groups`)
      .flatMap((g, i) => readOperationGroup(r, g, `${path}.groups[${i}]`) ?? []),
    groupColumns: readGroupColumns(r, o, path),
  };
  assign(program, "name", r.text(o, "name", path));
  assign(program, "description", r.text(o, "description", path));
  return program;
}

function readDiagram(r: Reader, value: unknown, path: string): DiagramSpec | undefined {
  const o = r.object(value, path);
  const id = o && r.id(o, path);
  if (!o || !id) return undefined;

  const layoutObj = r.object(o["layout"], `${path}.layout`) ?? {};
  const layoutPath = `${path}.layout`;
  const columnWidths: Record<string, number> = {};
  const widths = r.object(layoutObj["column_widths"], `${layoutPath}.column_widths`) ?? {};
  for (const key of Object.keys(widths)) {
    const width = r.number(widths, key, `${layoutPath}.column_widths`, { min: 20 });
    if (width !== undefined) columnWidths[key] = width;
  }
  const layout: DiagramSpec["layout"] = { columnWidths };
  assign(layout, "columnGap", r.number(layoutObj, "column_gap", layoutPath, { min: 0 }));
  assign(layout, "rowGap", r.number(layoutObj, "row_gap", layoutPath, { min: 0 }));

  const placements = r.list(o["placements"], `${path}.placements`).flatMap((item, i): PlacementSpec[] => {
    const itemPath = `${path}.placements[${i}]`;
    const p = r.object(item, itemPath);
    if (!p) return [];
    const ref = r.text(p, "ref", itemPath);
    const row = r.number(p, "row", itemPath, { integer: true, min: 0 });
    const column = r.number(p, "column", itemPath, { integer: true, min: 0 });
    if (!ref) r.issue(`${itemPath}.ref`, "missing ref");
    if (row === undefined) r.issue(`${itemPath}.row`, "missing row");
    if (column === undefined) r.issue(`${itemPath}.column`, "missing column");
    return ref && row !== undefined && column !== undefined ? [{ ref, row, column }] : [];
  });

  const diagram: DiagramSpec = { id, layout, placements };
  assign(diagram, "name", r.text(o, "name", path));
  assign(diagram, "description", r.text(o, "description", path));
  return diagram;
}

export function emptySpecification(): Specification {
  return { messageTypes: [], messages: [], programs: [], diagrams: [] };
}

/** Parse one YAML document into the domain model. Throws SpecParseError on structural problems. */
export function parseSpecification(yamlText: string, source = "<input>"): Specification {
  let doc: unknown;
  try {
    doc = parseYaml(yamlText);
  } catch (error) {
    const message = error instanceof YAMLParseError ? error.message : String(error);
    throw new SpecParseError([`${source}: ${message}`]);
  }

  const r = new Reader(source);
  const root = r.object(doc, "(root)") ?? {};
  const spec: Specification = {
    messageTypes: r
      .list(root["message_types"], "message_types")
      .flatMap((v, i) => readMessageType(r, v, `message_types[${i}]`) ?? []),
    messages: r.list(root["messages"], "messages").flatMap((v, i) => readMessage(r, v, `messages[${i}]`) ?? []),
    programs: r.list(root["programs"], "programs").flatMap((v, i) => readProgram(r, v, `programs[${i}]`) ?? []),
    diagrams: r.list(root["diagrams"], "diagrams").flatMap((v, i) => readDiagram(r, v, `diagrams[${i}]`) ?? []),
  };
  if (r.issues.length > 0) throw new SpecParseError(r.issues);
  return spec;
}

/** Concatenate several specifications. Duplicate ids are reported later by the validator. */
export function mergeSpecifications(specs: Specification[]): Specification {
  const merged = emptySpecification();
  for (const spec of specs) {
    merged.messageTypes.push(...spec.messageTypes);
    merged.messages.push(...spec.messages);
    merged.programs.push(...spec.programs);
    merged.diagrams.push(...spec.diagrams);
  }
  return merged;
}

async function collectYamlFiles(path: string): Promise<string[]> {
  const info = await stat(path);
  if (!info.isDirectory()) return [path];
  const entries = (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  const files: string[] = [];
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...(await collectYamlFiles(child)));
    else if ([".yaml", ".yml"].includes(extname(entry.name))) files.push(child);
  }
  return files;
}

/**
 * Load a specification from files and/or directories (directories are searched
 * recursively for *.yaml / *.yml in name order).
 */
export async function loadSpecification(paths: string[]): Promise<Specification> {
  const files = (await Promise.all(paths.map(collectYamlFiles))).flat();
  const specs: Specification[] = [];
  const issues: string[] = [];
  for (const file of files) {
    try {
      specs.push(parseSpecification(await readFile(file, "utf8"), file));
    } catch (error) {
      if (error instanceof SpecParseError) issues.push(...error.issues);
      else throw error;
    }
  }
  if (issues.length > 0) throw new SpecParseError(issues);
  return mergeSpecifications(specs);
}
