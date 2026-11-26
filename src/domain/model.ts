/**
 * Domain model: what the specification means.
 *
 * Nothing in here knows about coordinates, table sizes or HTML. Display-related
 * settings live only on DiagramSpec, which describes *what* to show and *where*
 * on the grid, never pixel positions of individual elements.
 */

export interface Specification {
  messageTypes: MessageType[];
  messages: Message[];
  programs: Program[];
  diagrams: DiagramSpec[];
}

/** A message format. */
export interface MessageType {
  id: string;
  name?: string;
  description?: string;
  /** Ordered, flat list of fields. Grouping never nests fields. */
  fields: Field[];
  groups: FieldGroup[];
  /** Optional display order / titles for group columns. */
  groupColumns: GroupColumn[];
}

export interface Field {
  id: string;
  name?: string;
  type?: string;
  length?: string;
  required?: boolean;
  description?: string;
  /** Any additional attributes written on the field. */
  attributes: Record<string, unknown>;
}

/** A classification axis. Each axis becomes one group column in the table. */
export interface GroupColumn {
  id: string;
  name?: string;
}

/** A logical annotation over contiguous fields, independent of physical structure. */
export interface FieldGroup {
  id: string;
  name?: string;
  description?: string;
  /** The classification axis (group column) this group belongs to. */
  column: string;
  fields: string[];
}

/** A concrete appearance of a message format in the data flow. */
export interface Message {
  id: string;
  name?: string;
  /** MessageType id. */
  type: string;
  description?: string;
}

export interface Program {
  id: string;
  name?: string;
  description?: string;
  operations: Operation[];
  groups: OperationGroup[];
  groupColumns: GroupColumn[];
}

/** Reference to a field of a concrete Message: `<message>.<field>`. */
export interface FieldRef {
  message: string;
  field: string;
}

/** A single transformation step. Specification only, never executable. */
export interface Operation {
  id: string;
  name?: string;
  inputs: FieldRef[];
  outputs: FieldRef[];
  description?: string;
  expression?: string;
  condition?: string;
}

export interface OperationGroup {
  id: string;
  name?: string;
  description?: string;
  column: string;
  operations: string[];
}

export interface DiagramSpec {
  id: string;
  name?: string;
  description?: string;
  layout: DiagramLayoutSpec;
  placements: PlacementSpec[];
}

export interface DiagramLayoutSpec {
  columnGap?: number;
  rowGap?: number;
  /** Column width overrides keyed by table column id (e.g. `description`, a group column id). */
  columnWidths: Record<string, number>;
}

export interface PlacementSpec {
  /** Message id or Program id. */
  ref: string;
  row: number;
  column: number;
}

export const DEFAULT_GROUP_COLUMN = "group";

export function formatFieldRef(ref: FieldRef): string {
  return `${ref.message}.${ref.field}`;
}
