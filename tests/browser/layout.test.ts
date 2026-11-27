import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileDiagram } from "../../src/compiler/compiler.js";
import type { Specification } from "../../src/domain/model.js";
import { loadSpecification, parseSpecification } from "../../src/parser/yaml.js";
import { layoutAndRoute } from "../../src/pipeline.js";
import { htmlId } from "../../src/renderer/escape.js";
import { renderHtml } from "../../src/renderer/html.js";
import type { Point, RoutedEdge } from "../../src/diagram/model.js";
import { launchBrowser } from "./browser.js";

/**
 * Renders diagrams in a real browser and checks that what the browser lays out
 * matches the geometry computed at build time: table boxes, row positions, no
 * clipped cell text, and line ends inside the rows they connect.
 */

/** Allowed difference between computed and rendered coordinates (sub-pixel rounding). */
const TOLERANCE = 0.5;

interface Measured {
  tables: Record<string, { x: number; y: number; width: number; height: number }>;
  rows: Record<string, { top: number; bottom: number }>;
  clipped: Array<{ row: string; text: string; scrollHeight: number; clientHeight: number }>;
  edges: Record<string, { start: { x: number; y: number }; end: { x: number; y: number } }>;
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
});

afterAll(async () => {
  await browser?.close();
});

async function measure(html: string): Promise<Measured> {
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const origin = document.querySelector(".diagram")!.getBoundingClientRect();
    const relative = (r: DOMRect) => ({ x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height });
    const result: Measured = { tables: {}, rows: {}, clipped: [], edges: {} };
    for (const section of document.querySelectorAll<HTMLElement>("section.ff-table")) {
      result.tables[section.id] = relative(section.getBoundingClientRect());
    }
    for (const tr of document.querySelectorAll<HTMLElement>("section.ff-table tbody tr")) {
      const r = relative(tr.getBoundingClientRect());
      result.rows[tr.id] = { top: r.y, bottom: r.y + r.height };
    }
    for (const box of document.querySelectorAll<HTMLElement>("section.ff-table td .ff-c")) {
      if (box.scrollHeight > box.clientHeight) {
        result.clipped.push({
          row: box.closest("tr")!.id,
          text: box.textContent ?? "",
          scrollHeight: box.scrollHeight,
          clientHeight: box.clientHeight,
        });
      }
    }
    for (const path of document.querySelectorAll<SVGPathElement>("svg.connections path[data-edge]")) {
      const length = path.getTotalLength();
      const start = path.getPointAtLength(0);
      const end = path.getPointAtLength(length);
      result.edges[path.dataset.edge!] = { start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y } };
    }
    return result;
  });
}

function checkDiagram(spec: Specification, diagramId: string) {
  const diagram = compileDiagram(spec, diagramId);
  const { layout, routing } = layoutAndRoute(diagram);
  const html = renderHtml(diagram, layout, routing);
  return { diagram, layout, routing, html };
}

async function expectBrowserMatchesLayout(spec: Specification, diagramId: string) {
  const { diagram, layout, html } = checkDiagram(spec, diagramId);
  const measured = await measure(html);

  // Tables are where the layout put them, with the computed size.
  for (const table of layout.tables) {
    const box = measured.tables[htmlId(table.tableId)];
    expect(box, table.tableId).toBeDefined();
    expect(Math.abs(box!.x - table.rect.x), `${table.tableId} x`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(box!.y - table.rect.y), `${table.tableId} y`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(box!.width - table.rect.width), `${table.tableId} width`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(box!.height - table.rect.height), `${table.tableId} height`).toBeLessThanOrEqual(TOLERANCE);

    // Every row starts and ends where the layout computed it.
    for (const row of table.rows) {
      const id = htmlId(table.tableId, row.rowId);
      const rendered = measured.rows[id];
      expect(rendered, id).toBeDefined();
      expect(Math.abs(rendered!.top - row.y), `${id} top`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(rendered!.bottom - (row.y + row.height)), `${id} bottom`).toBeLessThanOrEqual(TOLERANCE);
    }
  }

  // No cell needs more room than the estimate gave it.
  expect(measured.clipped).toEqual([]);

  // Each line starts in its source row and ends in its target row, at the table edge.
  const ports = layout.ports;
  for (const edge of diagram.edges) {
    const rendered = measured.edges[edge.id];
    expect(rendered, edge.id).toBeDefined();
    for (const [point, portId] of [
      [rendered!.start, edge.source],
      [rendered!.end, edge.target],
    ] as const) {
      const port = ports.get(portId)!;
      const row = measured.rows[htmlId(port.tableId, port.rowId)]!;
      expect(point.y, `${edge.id} at ${portId}`).toBeGreaterThan(row.top);
      expect(point.y, `${edge.id} at ${portId}`).toBeLessThan(row.bottom);
      const table = measured.tables[htmlId(port.tableId)]!;
      const onEdge = [table.x, table.x + table.width].some((x) => Math.abs(point.x - x) <= TOLERANCE);
      expect(onEdge, `${edge.id} x=${point.x} on an edge of ${port.tableId}`).toBe(true);
    }
  }
}

describe("rendered layout matches the computed geometry", () => {
  it("book order sample", async () => {
    await expectBrowserMatchesLayout(await loadSpecification(["examples/book-order.yaml"]), "book_order_flow");
  });

  it("book inventory sample (split files, two group columns, wrapped text)", async () => {
    await expectBrowserMatchesLayout(await loadSpecification(["examples/book-inventory"]), "book_inventory_flow");
  });

  it("large sample (120 fields)", async () => {
    await expectBrowserMatchesLayout(await loadSpecification(["examples/large-message.yaml"]), "large_message");
  });

  it("text that is hard to estimate", async () => {
    await expectBrowserMatchesLayout(parseSpecification(STRESS_SPEC, "stress.yaml"), "stress");
  });
});

describe("line selection", () => {
  /** Midpoints of route segments that no other line passes within `gap` px of, one per edge. */
  function clickablePoints(routes: RoutedEdge[], gap: number): Array<{ edgeId: string; point: Point }> {
    const distance = (p: Point, a: Point, b: Point) => {
      const dx = Math.max(Math.min(a.x, b.x) - p.x, 0, p.x - Math.max(a.x, b.x));
      const dy = Math.max(Math.min(a.y, b.y) - p.y, 0, p.y - Math.max(a.y, b.y));
      return Math.hypot(dx, dy);
    };
    const result: Array<{ edgeId: string; point: Point }> = [];
    for (const route of routes) {
      const others = routes.filter((r) => r !== route);
      for (const [k, a] of route.points.slice(0, -1).entries()) {
        const b = route.points[k + 1]!;
        const point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const free = others.every((o) => o.points.slice(0, -1).every((c, m) => distance(point, c, o.points[m + 1]!) > gap));
        if (free) {
          result.push({ edgeId: route.edgeId, point });
          break;
        }
      }
    }
    return result;
  }

  it("highlights the clicked line with every line joined to it until something else is clicked", async () => {
    const { routing, html } = checkDiagram(await loadSpecification(["examples/book-order.yaml"]), "book_order_flow");
    await page.setContent(html, { waitUntil: "load" });
    const origin = await page.evaluate(() => {
      const r = document.querySelector(".diagram")!.getBoundingClientRect();
      return { x: r.left + window.scrollX, y: r.top + window.scrollY };
    });
    const netOf = new Map(routing.routes.map((r) => [r.edgeId, r.net]));
    const netMembers = (edgeId: string) =>
      routing.routes.filter((r) => r.net === netOf.get(edgeId)).map((r) => r.edgeId).sort();
    const candidates = clickablePoints(routing.routes, 10);
    // A line of a branching net, then a line of another net.
    const first = candidates.find((c) => netMembers(c.edgeId).length > 2)!;
    const second = candidates.find((c) => netOf.get(c.edgeId) !== netOf.get(first.edgeId))!;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    const netCount = new Set(netOf.values()).size;

    const click = async (p: Point) => {
      const target = { x: origin.x + p.x, y: origin.y + p.y };
      await page.evaluate(({ x, y }) => window.scrollTo(Math.max(0, x - 400), Math.max(0, y - 300)), target);
      const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
      await page.mouse.click(target.x - scroll.x, target.y - scroll.y);
    };
    const state = () =>
      page.evaluate(() => {
        const net = document.activeElement?.closest(".ff-net");
        const lines = [...(net?.querySelectorAll<SVGPathElement>("path[data-edge]") ?? [])];
        const nets = [...document.querySelectorAll<SVGGElement>(".ff-net")];
        return {
          selected: lines.map((l) => l.dataset.edge!).sort(),
          widths: [...new Set(lines.map((l) => getComputedStyle(l).strokeWidth))],
          faded: nets.filter((g) => getComputedStyle(g).opacity !== "1").length,
        };
      });

    await click(first.point);
    expect(await state()).toEqual({ selected: netMembers(first.edgeId), widths: ["3px"], faded: netCount - 1 });

    await click(second.point);
    expect(await state()).toEqual({ selected: netMembers(second.edgeId), widths: ["3px"], faded: netCount - 1 });

    // A table cell is not part of any line: the selection is cleared.
    const cell = await page.locator("section.ff-table td").first().boundingBox();
    await page.mouse.click(cell!.x + 5, cell!.y + 5);
    expect(await state()).toEqual({ selected: [], widths: [], faded: 0 });
  });
});

/**
 * Text chosen to stress the width estimate: long CJK sentences, long Latin
 * words without spaces, wide Latin capitals, full-width symbols and digits,
 * explicit line breaks, monospace expressions, and a merged group cell whose
 * label needs more lines than the rows it spans.
 */
const STRESS_SPEC = `
message_types:
  - id: stress
    name: 文字幅の推定が難しいテキスト
    groups:
      - { id: g1, name: 結合されたセルに長いグループ名を入れて複数行に折り返させる, fields: [cjk, latin] }
    fields:
      - id: cjk
        name: 日本語の長い名称を持つフィールド
        type: string
        description: 全角文字だけで構成された長い説明文。句読点、括弧（）や「かぎ括弧」も含めて、何行にも折り返されることを確認する。
      - id: latin
        name: WWWWWWWWWW MMMMMMMM
        type: string
        description: WWWWWWWWWWWWWWWWWWWW MMMMMMMMMMMMMMMMMMMM QQQQQQQQQQQQQQQ wide capitals take more than the average width
      - id: nospace
        name: aVeryLongIdentifierWithoutAnySpacesThatMustBreakAnywhere
        type: string
        description: https://example.com/a/very/long/url/without/spaces/that/has/to/be/broken/somewhere/in/the/middle
      - id: mixed
        name: 混在 Mixed テキスト
        type: decimal(18,4)
        length: "１２３４５"
        description: "ISO 4217 の通貨コード (JPY/USD) と ①②③ や ＡＢＣ のような全角英数字・記号 ※〒♪ が混在する説明"
      - id: breaks
        name: 改行
        description: "1行目\\n2行目は少し長めにして折り返しも発生させるためのテキスト\\n3行目"
      - id: x
        name: 短い

messages:
  - { id: src, type: stress }
  - { id: dst, type: stress }

programs:
  - id: transform
    name: 変換プログラム
    groups:
      - { id: fn, name: "transformEverythingWithAVeryLongFunctionName()", column: function, operations: [calc, cond] }
    operations:
      - id: calc
        name: 計算
        inputs: [src.cjk, src.latin, src.nospace]
        outputs: [dst.cjk]
        description: 複数のフィールドを組み合わせて計算する
        expression: "round(toDecimal(latin) * 1.08 + lookup(nospace).rate / 100, 2, HALF_UP) ?? defaultValueForMissingInput"
      - id: cond
        name: 条件付き設定
        inputs: [src.mixed, src.breaks]
        outputs: [dst.mixed, dst.breaks]
        condition: "mixed != null && breaks.length() > 0 && WWWWWWWW == MMMMMMMM"
        expression: "mixed.toUpperCase()"
      - id: short
        inputs: [src.x]
        outputs: [dst.x]

diagrams:
  - id: stress
    placements:
      - { ref: src, row: 0, column: 0 }
      - { ref: transform, row: 0, column: 1 }
      - { ref: dst, row: 0, column: 2 }
`;
