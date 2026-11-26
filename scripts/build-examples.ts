/**
 * Generates the documentation set of every bundled sample into dist/<sample>/.
 *
 *   npm run examples
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildDocumentation } from "../src/documents/site.js";
import { loadSpecification } from "../src/parser/yaml.js";
import { formatDiagnostic } from "../src/validation/validator.js";

const SAMPLES: Array<[string, string[]]> = [
  ["book-order", ["examples/book-order.yaml"]],
  ["book-inventory", ["examples/book-inventory"]],
  ["large-message", ["examples/large-message.yaml"]],
];

await rm("dist", { recursive: true, force: true });
for (const [name, inputs] of SAMPLES) {
  const spec = await loadSpecification(inputs);
  const site = buildDocumentation(spec);
  for (const d of site.diagnostics) console.log(`  ${formatDiagnostic(d)}`);
  const directory = join("dist", name);
  await mkdir(directory, { recursive: true });
  for (const file of site.files) await writeFile(join(directory, file.path), file.content, "utf8");
  const crossings = site.diagrams.map((d) => `${d.diagramId}: ${d.routing.crossings} crossings`).join(", ");
  console.log(`${inputs.join(" ")} -> ${directory}/ (${site.files.length} files; ${crossings})`);
}
