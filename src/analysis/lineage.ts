import { formatFieldRef, type FieldRef, type Message, type Operation, type Program, type Specification } from "../domain/model.js";
import { Resolver } from "../validation/resolver.js";

/** One operation of one program. */
export interface OperationRef {
  program: Program;
  operation: Operation;
}

export interface FieldUsage {
  /** Operations that write the field. */
  writers: OperationRef[];
  /** Operations that read the field. */
  readers: OperationRef[];
}

export interface ProgramIo {
  /** Messages read by at least one operation, in order of first use. */
  inputs: Message[];
  /** Messages written by at least one operation, in order of first use. */
  outputs: Message[];
}

/**
 * Field-level data dependencies derived from the operations of a specification.
 * The specification only states which fields each operation reads and writes;
 * everything here (who writes a field, which programs touch a message, where a
 * value originally comes from) is computed from that.
 */
export class Lineage {
  readonly resolver: Resolver;
  private readonly usage = new Map<string, FieldUsage>();
  private readonly io = new Map<string, ProgramIo>();
  private readonly producers = new Map<string, Program[]>();
  private readonly consumers = new Map<string, Program[]>();

  constructor(readonly spec: Specification) {
    this.resolver = new Resolver(spec);
    for (const ref of this.resolver.allOperations()) {
      const { program, operation } = ref;
      const io = this.io.get(program.id) ?? { inputs: [], outputs: [] };
      this.io.set(program.id, io);
      for (const input of operation.inputs) {
        this.fieldUsage(input).readers.push(ref);
        this.link(input, io.inputs, this.consumers, program);
      }
      for (const output of operation.outputs) {
        this.fieldUsage(output).writers.push(ref);
        this.link(output, io.outputs, this.producers, program);
      }
    }
  }

  /** Writers and readers of a field (empty lists for an untouched field). */
  fieldUsage(ref: FieldRef): FieldUsage {
    const key = formatFieldRef(ref);
    let usage = this.usage.get(key);
    if (!usage) {
      usage = { writers: [], readers: [] };
      this.usage.set(key, usage);
    }
    return usage;
  }

  programIo(program: Program): ProgramIo {
    return this.io.get(program.id) ?? { inputs: [], outputs: [] };
  }

  /** Programs that write to / read from the message, in order of first use. */
  producersOf(message: Message): Program[] {
    return this.producers.get(message.id) ?? [];
  }

  consumersOf(message: Message): Program[] {
    return this.consumers.get(message.id) ?? [];
  }

  /** Messages of the given message type, in specification order. */
  messagesOfType(typeId: string): Message[] {
    return this.spec.messages.filter((m) => m.type === typeId);
  }

  /**
   * The fields a value ultimately comes from: follow writers' inputs upstream
   * until reaching fields nobody writes. Each field is visited once, so cycles
   * end the walk. A field nobody writes is its own origin; a value computed
   * only from constants (operations without inputs) has no origin fields.
   */
  originsOf(ref: FieldRef): FieldRef[] {
    if (this.fieldUsage(ref).writers.length === 0) return [ref];
    const origins: FieldRef[] = [];
    const visited = new Set<string>();
    const stack: FieldRef[] = [ref];
    while (stack.length > 0) {
      const current = stack.pop()!;
      const key = formatFieldRef(current);
      if (visited.has(key)) continue;
      visited.add(key);
      const inputs = this.fieldUsage(current).writers.flatMap((w) => w.operation.inputs);
      if (current !== ref && this.fieldUsage(current).writers.length === 0) origins.push(current);
      // Push in reverse so inputs are visited in their written order.
      for (let k = inputs.length - 1; k >= 0; k--) stack.push(inputs[k]!);
    }
    return origins;
  }

  private link(ref: FieldRef, messages: Message[], byMessage: Map<string, Program[]>, program: Program): void {
    const message = this.resolver.messages.get(ref.message);
    if (!message) return;
    if (!messages.includes(message)) messages.push(message);
    const programs = byMessage.get(message.id) ?? [];
    if (!programs.includes(program)) programs.push(program);
    byMessage.set(message.id, programs);
  }
}

/**
 * Input/output cardinality of an operation: "1:1", "N:1", "1:N", "N:M", or
 * "0:N" for values created without inputs and "N:0" for inputs that are only
 * checked or discarded.
 */
export function cardinality(operation: Operation): string {
  const side = (n: number) => (n === 0 ? "0" : n === 1 ? "1" : "N");
  const inputs = side(operation.inputs.length);
  const outputs = side(operation.outputs.length);
  return `${inputs}:${inputs === "N" && outputs === "N" ? "M" : outputs}`;
}
