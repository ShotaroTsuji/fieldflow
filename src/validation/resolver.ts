import type {
  Field,
  FieldRef,
  Message,
  MessageType,
  Operation,
  Program,
  Specification,
} from "../domain/model.js";

export interface ResolvedFieldRef {
  message: Message;
  messageType: MessageType;
  field: Field;
  /** Position of the field in its message type. */
  index: number;
}

/**
 * Id lookups over a specification. When ids are duplicated the first
 * definition wins; the validator reports the duplicates.
 */
export class Resolver {
  readonly messageTypes = new Map<string, MessageType>();
  readonly messages = new Map<string, Message>();
  readonly programs = new Map<string, Program>();
  private readonly fieldIndexes = new Map<MessageType, Map<string, number>>();

  constructor(readonly spec: Specification) {
    for (const t of spec.messageTypes) setOnce(this.messageTypes, t.id, t);
    for (const m of spec.messages) setOnce(this.messages, m.id, m);
    for (const p of spec.programs) setOnce(this.programs, p.id, p);
  }

  messageTypeOf(message: Message): MessageType | undefined {
    return this.messageTypes.get(message.type);
  }

  fieldIndex(messageType: MessageType): Map<string, number> {
    let index = this.fieldIndexes.get(messageType);
    if (!index) {
      index = new Map();
      messageType.fields.forEach((f, i) => setOnce(index!, f.id, i));
      this.fieldIndexes.set(messageType, index);
    }
    return index;
  }

  resolveFieldRef(ref: FieldRef): ResolvedFieldRef | undefined {
    const message = this.messages.get(ref.message);
    const messageType = message && this.messageTypeOf(message);
    if (!message || !messageType) return undefined;
    const index = this.fieldIndex(messageType).get(ref.field);
    if (index === undefined) return undefined;
    return { message, messageType, field: messageType.fields[index]!, index };
  }

  /** Message or Program with the given id (they share the table namespace). */
  tableTarget(id: string): { kind: "message"; message: Message } | { kind: "program"; program: Program } | undefined {
    const message = this.messages.get(id);
    if (message) return { kind: "message", message };
    const program = this.programs.get(id);
    if (program) return { kind: "program", program };
    return undefined;
  }

  *allOperations(): Generator<{ program: Program; operation: Operation }> {
    for (const program of this.spec.programs) {
      for (const operation of program.operations) yield { program, operation };
    }
  }
}

function setOnce<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (!map.has(key)) map.set(key, value);
}
