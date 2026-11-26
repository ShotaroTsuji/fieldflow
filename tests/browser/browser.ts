import { chromium, type Browser } from "playwright";

/**
 * Launch a headless browser for layout measurements.
 *
 * FIELDFLOW_BROWSER selects it: "chrome" (the installed Google Chrome),
 * "chromium" (Playwright's bundled build, `npx playwright install chromium`)
 * or "msedge". By default the installed Chrome is tried first.
 */
export async function launchBrowser(): Promise<Browser> {
  const requested = process.env.FIELDFLOW_BROWSER;
  const candidates = requested ? [requested] : ["chrome", "chromium"];
  const errors: string[] = [];
  for (const name of candidates) {
    try {
      return await chromium.launch(name === "chromium" ? {} : { channel: name });
    } catch (error) {
      errors.push(`${name}: ${(error instanceof Error ? error.message : String(error)).split("\n")[0]}`);
    }
  }
  throw new Error(
    `No browser available for the layout tests. Install Google Chrome or run \`npx playwright install chromium\`.\n${errors.join("\n")}`,
  );
}
