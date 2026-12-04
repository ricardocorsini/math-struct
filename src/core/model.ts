import { paperGeometry, type PaperGeometry, type PrintSettings } from "./paper";
import type { TableColumn } from "./table";
import type { ModelInfo } from "./modelInfo";
import type { NumberFormat } from "./numberFormat";
import { inlineLinks, type NavigationLink } from "./navigation";
import { expressionOperand, type VerificationOperand, type VerificationOperator } from "./verification";
import {
  LINE_BREAK, normalizeText, paragraphsOf, resolveMathAppearance, resolveParagraph,
  type NoteFormat, type RegionDecoration, type WorksheetStyles,
} from "./textFormat";
export const PAGE_WIDTH = 794;
export const PAGE_HEIGHT = 1123;
export const BODY_WIDTH = 682;
export const BODY_HEIGHT = 902;
export const FORMAT_VERSION = 2;
export const MAX_PAGES = 60;
export const MAX_BLOCKS = 650;
export { LINE_BREAK };
export type IndexBase = 0 | 1;
export const DEFAULT_INDEX_BASE: IndexBase = 1;
export type BlockKind = Block["kind"];
export interface Point {
  x: number;
  y: number;
}

interface Base {
  scratch?: boolean;
  anchor?: string;
  links?: NavigationLink[];
  decoration?: RegionDecoration;
  id: string;
  x: number;
  y: number;
  w: number;
  label: string;
}
export interface MathAppearance {
  font?: "serif" | "sans-serif";
  size?: number;
  color?: string;
  bold?: boolean;
}
export interface Equation extends Base {
  appearance?: MathAppearance;
  mathStyle?: string;
  kind: "equation";
  source: string;
  sourceFormat?: "latex";
  product?: "dot" | "juxtaposed";
  unit: string;
  precision: number;
  numberFormat?: NumberFormat;
  substitution: boolean;
}
export interface Note extends Base {
  kind: "text";
  text: string;
  style: "body" | "heading";
  formatting?: NoteFormat;
}
export const MAX_PLOT_SERIES = 8;
export const PLOT_LINES = ["solid", "dash", "dot", "none"] as const;
export const PLOT_MARKERS = [
  "none",
  "circle",
  "square",
  "triangle",
  "diamond",
] as const;
export type PlotLine = (typeof PLOT_LINES)[number];
export type PlotMarker = (typeof PLOT_MARKERS)[number];

interface SeriesAppearance {
  id: string;
  name: string;
  line: PlotLine;
  marker: PlotMarker;
  visible: boolean;
}
export type PlotSeries = SeriesAppearance &
  (
    | {
        source: "function";
        expression: string;
        variable: string;
        start: string;
        end: string;
      }
    | { source: "vectors"; x: string; y: string }
    | { source: "columns"; xColumn: string; yColumn: string }
  );
export interface Plot extends Base {
  kind: "plot";
  expression: string;
  variable: string;
  start: string;
  end: string;
  xUnit: string;
  yUnit: string;
  series?: PlotSeries[];
}

export interface Figure extends Base {
  kind: "image";
  src: string;
  height: number;
}
export interface Summary extends Base {
  kind: "summary";
  target: string;
  missingTarget?: string;
}
export interface DataTable extends Base {
  kind: "table";
  mode: "input" | "result";
  target: string;
  columns: TableColumn[];
  rows: string[][];
}
export interface Verification extends Base {
  kind: "verification";
  left: VerificationOperand;
  operator: VerificationOperator;
  right: VerificationOperand;
}
export type Block = Equation | Note | Plot | Figure | Summary | DataTable | Verification;
export interface PageBreak {
  id: string;
  name: string;
  startY: number;
}
// The paged editor projects document coordinates into these temporary bands.
export interface Sheet extends PageBreak {
  endY: number;
  blocks: Block[];
  geometry: PaperGeometry;
  contentHeight: number;
}
export interface UnitDefinition {
  symbol: string;
  factor: number;
  reference: string;
}
export interface Worksheet {
  format: "openstruct.mathstruct";
  version: typeof FORMAT_VERSION;
  documentId: string;
  title: string;
  indexBase: IndexBase;
  customUnits?: UnitDefinition[];
  modelInfo?: ModelInfo;
  styles?: WorksheetStyles;
  numberFormat?: NumberFormat;
  blocks: Block[];
  print: PrintSettings & { breaks: PageBreak[] };
}
export const uid = () => crypto.randomUUID();
export function plotSeries(plot: Plot): PlotSeries[] {
  return (
    plot.series ?? [
      {
        id: plot.id,
        name: "Série 1",
        source: "function",
        line: "solid",
        marker: "none",
        visible: true,
        expression: plot.expression,
        variable: plot.variable,
        start: plot.start,
        end: plot.end,
      },
    ]
  );
}

export function createPlotSeries(
  source: PlotSeries["source"],
  index: number,
  plot: Plot,
): PlotSeries {
  const base = {
    id: uid(),
    name: "Série " + (index + 1),
    visible: true,
  };
  const markers = ["circle", "square", "triangle", "diamond"] as const;
  const marker = markers[index % markers.length];
  if (source === "columns")
    return { ...base, source, line: "none", marker, xColumn: "", yColumn: "" };
  if (source === "vectors")
    return { ...base, source, line: "none", marker, x: "", y: "[5; 8; 13]" };
  const reference =
    plot.series?.find((entry) => entry.source === "function") ?? plot;
  return {
    ...base,
    source,
    line: PLOT_LINES[index % 3],
    marker: index < 3 ? "none" : marker,
    expression: reference.expression,
    variable: reference.variable,
    start: reference.start,
    end: reference.end,
  };
}

export function createTableColumn(index: number): TableColumn {
  return { id: "col" + uid().replaceAll("-", ""), title: "Coluna " + (index + 1), unit: "" };
}
export function blank(): Worksheet {
  return {
    format: "openstruct.mathstruct",
    version: FORMAT_VERSION,
    documentId: uid(),
    title: "Sem título",
    indexBase: DEFAULT_INDEX_BASE,
    blocks: [],
    print: {
      paper: "A4",
      orientation: "portrait",
      breaks: [{ id: uid(), name: "Memória de cálculo", startY: 0 }],
    },
  };
}
export function ordered<T extends Block>(blocks: readonly T[]): T[] {
  return [...blocks].sort((a, b) => {
    const position = a.y - b.y || a.x - b.x;
    if (position || a.id === b.id) return position;
    // IDs are opaque. Distinct Unicode spellings must also break an exact tie.
    return a.id < b.id ? -1 : 1;
  });
}
export function validPageStarts(breaks: PageBreak[]) {
  return (
    breaks[0]?.startY === 0 &&
    breaks.every(
      (p, i) =>
        Number.isFinite(p.startY) &&
        p.startY <= Number.MAX_SAFE_INTEGER &&
        (i === 0 || p.startY > breaks[i - 1].startY),
    )
  );
}
export function pageIndexAt(breaks: PageBreak[], y: number) {
  const next = breaks.findIndex((p) => p.startY > y);
  return next < 0 ? breaks.length - 1 : Math.max(0, next - 1);
}
export function projectPages(doc: Worksheet, reportFileName?: string): Sheet[] {
  const { breaks } = doc.print;
  const geometry = paperGeometry(doc.print, reportFileName);
  const pages: Sheet[] = breaks.map((p, i) => ({
    ...p,
    endY:
      breaks[i + 1]?.startY ??
      Math.min(Number.MAX_SAFE_INTEGER, p.startY + geometry.height),
    blocks: [],
    geometry,
    contentHeight: breaks[i + 1]
      ? Math.min(geometry.bodyHeight, breaks[i + 1].startY - p.startY)
      : geometry.bodyHeight,
  }));
  const last = pages.at(-1)!;
  for (const b of doc.blocks) {
    const page = pages[pageIndexAt(breaks, b.y)];
    page.blocks.push(b);
    if (page === last) page.endY = Math.max(page.endY, b.y + blockHeight(b, doc.styles));
  }
  return pages;
}
// Reordering or removing an entire page moves its band, including off-paper content.
export function arrangePages(doc: Worksheet, pages: Sheet[]): Worksheet {
  const breaks: PageBreak[] = [];
  const blocks: Block[] = [];
  let startY = 0;
  for (const page of pages) {
    breaks.push({ id: page.id, name: page.name, startY });
    for (const b of page.blocks)
      blocks.push(
        startY === page.startY ? b : { ...b, y: startY + (b.y - page.startY) },
      );
    startY += page.endY - page.startY;
  }
  return { ...doc, blocks, print: { ...doc.print, breaks } };
}
export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));
// Textareas expose LF on every platform, including for old files written with CRLF.
export function noteText(text: string) {
  return normalizeText(text);
}
function contentHeight(b: Block, styles?: WorksheetStyles) {
  if (b.kind === "plot") return 212 + (b.series?.length ?? 0) * 35;
  if (b.kind === "image") return b.height + (b.label ? 23 : 0);
  if (b.kind === "text") {
    const text = noteText(b.text);
    if (b.formatting || styles?.paragraphDefault || styles?.paragraphs?.length) {
      const paragraphs = new Map(b.formatting?.paragraphs?.map((p) => [p.index, p]));
      return paragraphsOf(text).reduce((height, part) => {
        const format = paragraphs.get(part.index), look = resolveParagraph(b.style, format, styles);
        const width = b.w - look.indent - (format?.list ? 26 : 0);
        const perLine = Math.max(7, width / (look.size * (look.font === "mono" ? 0.61 : 0.54)));
        const lines = part.text.split(LINE_BREAK).reduce((count, line) =>
          count + Math.max(1, Math.ceil(line.replaceAll("\t", " ".repeat(look.tabSize)).length / perLine)), 0);
        return height + lines * look.size * (look.role === "body" ? 1.6 : 1.3) + (part.index ? 4 : 0);
      }, 0);
    }
    const heading = b.style === "heading";
    const perLine = Math.max(7, b.w / (heading ? 10 : 7));
    const lines = text
      .split(/[\n\u2028]/)
      .reduce(
        (count, line) => count + Math.max(1, Math.ceil(line.length / perLine)),
        0,
      );
    return lines * (heading ? 26 : 22) + 4 * (text.split("\n").length - 1);
  }
  if (b.kind === "summary") return 70;
  if (b.kind === "verification") return 155;
  if (b.kind === "table") return 98 + Math.min(b.mode === "input" ? b.rows.length : 4, 4) * 25;
  const size = resolveMathAppearance(b, styles)?.size ?? 19;
  return (b.substitution ? 91 : 69) + Math.max(0, size - 19) * (b.substitution ? 2 : 1.4);
}
export function blockHeight(b: Block, styles?: WorksheetStyles) {
  const links = b.links?.length ?? 0;
  const inText = b.kind === "text" && b.links ? inlineLinks(noteText(b.text), b.links).length : 0;
  return contentHeight(b, styles) + (b.anchor ? 20 : 0) + (links - inText) * 24;
}
export function createBlock(kind: BlockKind, x: number, y: number): Block {
  const widths = {
    equation: 330,
    text: 470,
    plot: 570,
    image: 300,
    summary: 320,
    table: 430,
    verification: 460,
  };
  const w = widths[kind];
  const base = {
    id: uid(),
    x: clamp(x, 0, Number.MAX_SAFE_INTEGER),
    y: clamp(y, 0, Number.MAX_SAFE_INTEGER),
    w,
    label: "",
  };
  switch (kind) {
    case "equation":
      return {
        ...base,
        kind,
        source: "",
        unit: "",
        precision: 4,
        substitution: false,
      };
    case "text":
      return { ...base, kind, text: "Novo texto", style: "body" };
    case "plot":
      return {
        ...base,
        kind,
        label: "Gráfico XY",
        expression: "x",
        variable: "x",
        start: "0",
        end: "1",
        xUnit: "",
        yUnit: "",
      };
    case "image":
      return { ...base, kind, src: "", height: 120 };
    case "summary":
      return { ...base, kind, target: "" };
    case "verification":
      return { ...base, kind, left: expressionOperand(), operator: "<=", right: expressionOperand() };
    case "table":
      return {
        ...base, kind, label: "Tabela de dados", mode: "input", target: "",
        columns: [createTableColumn(0), createTableColumn(1)],
        rows: [["", ""], ["", ""], ["", ""]],
      };
  }
}
// Find the first free vertical interval in the new block's column.
export function placeBlock(
  blocks: readonly Block[],
  block: Block,
  bottom = Number.MAX_SAFE_INTEGER,
  styles?: WorksheetStyles,
): Block | undefined {
  let y = block.y;
  const height = blockHeight(block, styles);
  for (const other of ordered(blocks)) {
    if (y + height + 6 <= other.y) break;
    if (other.x + other.w <= block.x || block.x + block.w <= other.x) continue;
    const after = other.y + blockHeight(other, styles);
    if (y < after + 6) y = block.y + Math.ceil((after + 12 - block.y) / 8) * 8;
  }
  return y + height <= Math.min(bottom, Number.MAX_SAFE_INTEGER)
    ? { ...block, y }
    : undefined;
}

export function insertPrintBreak(
  doc: Worksheet,
  startY: number,
  id: string = uid(),
): Worksheet {
  if (
    !Number.isFinite(startY) ||
    startY <= 0 ||
    startY > Number.MAX_SAFE_INTEGER ||
    doc.print.breaks.length >= MAX_PAGES ||
    doc.print.breaks.some((p) => p.startY === startY)
  )
    throw new Error(
      "Escolha uma posição Y positiva e diferente das outras quebras (máximo de 60 páginas).",
    );
  const next = { id, name: "Página " + (doc.print.breaks.length + 1), startY };
  return {
    ...doc,
    print: {
      ...doc.print,
      breaks: [...doc.print.breaks, next].sort((a, b) => a.startY - b.startY),
    },
  };
}
export function movePrintBreak(
  doc: Worksheet,
  id: string,
  startY: number,
): Worksheet {
  const current = doc.print.breaks.find((p) => p.id === id);
  if (!current || current === doc.print.breaks[0])
    throw new Error("A primeira quebra permanece na origem.");
  if (startY === current.startY) return doc;
  if (
    !Number.isFinite(startY) ||
    startY <= 0 ||
    startY > Number.MAX_SAFE_INTEGER ||
    doc.print.breaks.some((p) => p.id !== id && p.startY === startY)
  )
    throw new Error("Posição inválida ou já ocupada por outra quebra.");
  return {
    ...doc,
    print: {
      ...doc.print,
      breaks: doc.print.breaks
        .map((p) => (p.id === id ? { ...p, startY } : p))
        .sort((a, b) => a.startY - b.startY),
    },
  };
}
export function removePrintBreak(doc: Worksheet, id: string): Worksheet {
  if (id === doc.print.breaks[0].id)
    throw new Error("A primeira quebra permanece na origem.");
  if (!doc.print.breaks.some((p) => p.id === id)) return doc;
  return {
    ...doc,
    print: {
      ...doc.print,
      breaks: doc.print.breaks.filter((p) => p.id !== id),
    },
  };
}
