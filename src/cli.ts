import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildDocumentation } from "./documents/site.js";
import { loadSpecification, SpecParseError } from "./parser/yaml.js";
import { renderDiagram, ValidationFailedError } from "./pipeline.js";
import { formatDiagnostic, validateSpecification, type Diagnostic } from "./validation/validator.js";

const USAGE = `Usage:
  fieldflow validate <spec.yaml|dir>...
  fieldflow render <spec.yaml|dir>... [--diagram <id>] [--output <file|dir>]
  fieldflow docs <spec.yaml|dir>... [--output <dir>] [--no-diagrams]

Commands:
  validate   Check ids, references, groups and placements. Exit code 1 on errors.
  render     Generate a static HTML diagram.
             With --diagram, --output is the HTML file (default: dist/<id>.html).
             Without --diagram, every diagram is rendered into the --output
             directory (default: dist/) as <id>.html.
  docs       Generate the documentation set into the --output directory
             (default: dist/): index.html, field-definitions.html,
             field-mappings.html, program-specs.html and every diagram.

Directories are searched recursively for *.yaml / *.yml files, which are merged.`;

interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
}

const defaultIo: Io = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        diagram: { type: "string", short: "d" },
        output: { type: "string", short: "o" },
        "no-diagrams": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    io.err(USAGE);
    return 2;
  }
  const [command, ...inputs] = parsed.positionals;
  if (parsed.values.help || !command) {
    io.out(USAGE);
    return command || parsed.values.help ? 0 : 2;
  }
  if (command !== "validate" && command !== "render" && command !== "docs") {
    io.err(`unknown command "${command}"\n${USAGE}`);
    return 2;
  }
  if (inputs.length === 0) {
    io.err(`missing specification file\n${USAGE}`);
    return 2;
  }

  try {
    const spec = await loadSpecification(inputs);
    if (command === "validate") {
      const result = validateSpecification(spec);
      printDiagnostics(result.diagnostics, io);
      const summary = `${result.errors.length} error(s), ${result.warnings.length} warning(s)`;
      if (result.ok) io.out(`OK: ${summary}`);
      else io.err(`FAILED: ${summary}`);
      return result.ok ? 0 : 1;
    }

    if (command === "docs") {
      const site = buildDocumentation(spec, { diagrams: !parsed.values["no-diagrams"] });
      printDiagnostics(site.diagnostics, io);
      const directory = parsed.values.output ?? "dist";
      await mkdir(resolve(directory), { recursive: true });
      for (const file of site.files) {
        await writeFile(join(directory, file.path), file.content, "utf8");
        io.out(`wrote ${join(directory, file.path)}`);
      }
      for (const diagram of site.diagrams) {
        for (const edge of diagram.routing.unrouted) io.err(`warning: ${diagram.diagramId}: edge ${edge}: no obstacle-free route found`);
      }
      return 0;
    }

    const diagramIds = parsed.values.diagram ? [parsed.values.diagram] : spec.diagrams.map((d) => d.id);
    if (diagramIds.length === 0) {
      io.err("the specification defines no diagrams");
      return 1;
    }
    let printed = false;
    for (const id of diagramIds) {
      const rendered = renderDiagram(spec, id);
      if (!printed) {
        printDiagnostics(rendered.diagnostics, io);
        printed = true;
      }
      const output = parsed.values.diagram
        ? (parsed.values.output ?? join("dist", `${id}.html`))
        : join(parsed.values.output ?? "dist", `${id}.html`);
      await mkdir(dirname(resolve(output)), { recursive: true });
      await writeFile(output, rendered.html, "utf8");
      for (const edge of rendered.routing.unrouted) io.err(`warning: edge ${edge}: no obstacle-free route found`);
      io.out(`wrote ${output}`);
    }
    return 0;
  } catch (error) {
    if (error instanceof SpecParseError) {
      for (const issue of error.issues) io.err(`error [parse] ${issue}`);
      return 1;
    }
    if (error instanceof ValidationFailedError) {
      printDiagnostics(error.diagnostics, io);
      return 1;
    }
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

function printDiagnostics(diagnostics: Diagnostic[], io: Io): void {
  for (const d of diagnostics) (d.severity === "error" ? io.err : io.out)(formatDiagnostic(d));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
