import {
  paperGeometry,
  PAPER_FORMATS,
  type PrintSettings,
  type PaperName,
  type ReportIdentity,
} from "./paper";
import { MAX_CELL_LENGTH, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, tableColumnIdentifier } from "./table";
import { formulaSyntax } from "./syntax";
import { MODEL_LIMITS, validateRevision, type ModelInfo } from "./modelInfo";
import { MAX_DENOMINATOR, MAX_FORMAT_DIGITS, NUMBER_NOTATIONS, type NumberFormat } from "./numberFormat";
import {
  COLOR, EMPHASIS, MAX_NAMED_STYLES, MAX_NOTE_LENGTH, MAX_STYLE_NAME,
  TEXT_ALIGNMENTS, TEXT_FONTS, TEXT_ROLES, insideSurrogate, normalizeText, paragraphsOf,
  type NamedStyle, type NoteFormat, type ParagraphAppearance, type ParagraphFormat,
  type RegionDecoration, type TextSpan, type WorksheetStyles,
} from "./textFormat";
import {
  anchorName, MAX_ANCHOR_NAME, MAX_LINK_DESTINATION, MAX_LINK_LABEL, MAX_LINKS_PER_REGION,
  validInlineText, webDestination, worksheetLinkPath, type NavigationLink,
} from "./navigation";
import { isVerificationOperator, type VerificationOperand } from "./verification";
import { MAX_CUSTOM_UNITS, MAX_UNIT_SYMBOL, MAX_UNIT_REFERENCE, resolveUnits } from "./units";
import {
  BODY_HEIGHT,
  BODY_WIDTH,
  DEFAULT_INDEX_BASE,
  FORMAT_VERSION,
  MAX_BLOCKS,
  MAX_PAGES,
  MAX_PLOT_SERIES,
  PLOT_LINES,
  PLOT_MARKERS,
  PAGE_HEIGHT,
  uid,
  validPageStarts,
  type Block,
  type MathAppearance,
  type PageBreak,
  type PlotSeries,
  type Worksheet,
} from "./model";

export const MAX_FILE_BYTES = 16 * 1024 * 1024;
export const REGION_FORMAT = "openstruct.mathstruct.regions";
export type RegionTransfer = Pick<Worksheet, "documentId" | "blocks" | "styles">;
export const validImage = (s: string) =>
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z\d+/]+={0,2}$/.test(s);
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Objeto inválido no arquivo.");
  return v as Record<string, unknown>;
}
function str(v: unknown, limit = 1200) {
  if (typeof v !== "string" || v.length > limit)
    throw new Error("Campo de texto inválido no arquivo.");
  return v;
}
function num(v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
    throw new Error("Coordenada ou propriedade numérica inválida.");
  return v;
}
function readNumberFormat(raw: unknown): NumberFormat {
  const f = obj(raw);
  const notation = NUMBER_NOTATIONS.find((choice) => choice === f.notation);
  if (!notation || !Number.isInteger(f.digits) || !Number.isInteger(f.maxDenominator) ||
      typeof f.trailingZeros !== "boolean" || typeof f.mixedFractions !== "boolean" ||
      (f.decimalSeparator !== "comma" && f.decimalSeparator !== "point"))
    throw new Error("Formato numérico inválido no arquivo.");
  return {
    notation,
    digits: num(f.digits, notation === "decimal" ? 0 : 1, MAX_FORMAT_DIGITS),
    maxDenominator: num(f.maxDenominator, 1, MAX_DENOMINATOR),
    trailingZeros: f.trailingZeros,
    decimalSeparator: f.decimalSeparator,
    zeroThreshold: num(f.zeroThreshold, 0, Number.MAX_VALUE),
    mixedFractions: f.mixedFractions,
  };
}
function uniqueId(v: unknown, ids: Set<string>) {
  const id = str(v, 100);
  if (!id || ids.has(id)) throw new Error("Identificador ausente ou repetido.");
  ids.add(id);
  return id;
}

function documentId(value: unknown) {
  const id = str(value, 100);
  if (!id) throw new Error("Identificador da memória vazio.");
  return id;
}

function readNavigationLinks(raw: unknown, text: boolean): NavigationLink[] {
  if (!Array.isArray(raw) || raw.length > MAX_LINKS_PER_REGION)
    throw new Error("Lista de vínculos de navegação inválida.");
  const ids = new Set<string>();
  return raw.map((value) => {
    const link = obj(value), dest = obj(link.destination);
    const id = uniqueId(link.id, ids);
    const label = str(link.label, MAX_LINK_LABEL).trim();
    if (!label) throw new Error("O vínculo de navegação precisa de um rótulo.");
    const inlineText = link.inlineText === undefined ? undefined : str(link.inlineText, MAX_LINK_LABEL);
    if (inlineText !== undefined && (!text || !validInlineText(inlineText)))
      throw new Error("Trecho do vínculo de navegação inválido.");
    const base = { id, label, ...(inlineText === undefined ? {} : { inlineText }) };
    switch (dest.kind) {
      case "anchor":
        return {
          ...base,
          destination: {
            kind: "anchor",
            regionId: str(dest.regionId, 100),
            ...(dest.hint === undefined ? {} : { hint: anchorName(str(dest.hint, MAX_ANCHOR_NAME)) }),
          },
        };
      case "file":
        return { ...base, destination: { kind: "file", path: worksheetLinkPath(str(dest.path, MAX_LINK_DESTINATION)) } };
      case "web":
        return { ...base, destination: { kind: "web", url: webDestination(str(dest.url, MAX_LINK_DESTINATION)) } };
      default:
        throw new Error("Tipo de vínculo de navegação desconhecido.");
    }
  });
}

function readVerificationOperand(value: unknown): VerificationOperand {
  const operand = obj(value);
  if (operand.mode === "expression")
    return { mode: "expression", expression: str(operand.expression) };
  if (operand.mode === "result") {
    const target = str(operand.target, 100);
    return {
      mode: "result",
      target,
      ...(!target && operand.missingTarget !== undefined
        ? { missingTarget: str(operand.missingTarget, 100) }
        : {}),
    };
  }
  throw new Error("Origem de verificação inválida no arquivo.");
}

function readMathAppearance(value: unknown): MathAppearance {
  const a = obj(value);
  if (a.font !== undefined && a.font !== "serif" && a.font !== "sans-serif")
    throw new Error("Fonte matemática inválida.");
  if (a.bold !== undefined && typeof a.bold !== "boolean")
    throw new Error("Negrito inválido.");
  if (a.color !== undefined && (typeof a.color !== "string" || !/^#[0-9a-f]{6}$/i.test(a.color)))
    throw new Error("Cor matemática inválida.");
  return {
    ...(a.font === undefined ? {} : { font: a.font }),
    ...(a.size === undefined ? {} : { size: num(a.size, 10, 48) }),
    ...(a.color === undefined ? {} : { color: a.color }),
    ...(a.bold === undefined ? {} : { bold: a.bold }),
  };
}

function color(value: unknown) {
  if (typeof value !== "string" || !COLOR.test(value)) throw new Error("Cor inválida no arquivo.");
  return value;
}

function styleId(value: unknown) {
  const id = str(value, 100);
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) throw new Error("Identificador de estilo inválido.");
  return id;
}

function readEmphasis(value: Record<string, unknown>) {
  return Object.fromEntries(EMPHASIS.flatMap((key) => {
    const flag = value[key];
    if (flag === undefined) return [];
    if (typeof flag !== "boolean") throw new Error("Ênfase de texto inválida.");
    return [[key, flag]];
  }));
}

function readParagraphAppearance(raw: unknown): ParagraphAppearance {
  const a = obj(raw);
  const choice = <T extends string>(v: unknown, options: readonly T[]): T => {
    if (typeof v !== "string" || !options.includes(v as T)) throw new Error("Opção de parágrafo inválida.");
    return v as T;
  };
  if (a.tabSize !== undefined && !Number.isInteger(a.tabSize)) throw new Error("Tabulação inválida.");
  return {
    ...readEmphasis(a),
    ...(a.role === undefined ? {} : { role: choice(a.role, TEXT_ROLES) }),
    ...(a.font === undefined ? {} : { font: choice(a.font, TEXT_FONTS) }),
    ...(a.align === undefined ? {} : { align: choice(a.align, TEXT_ALIGNMENTS) }),
    ...(a.size === undefined ? {} : { size: num(a.size, 10, 48) }),
    ...(a.indent === undefined ? {} : { indent: num(a.indent, 0, 120) }),
    ...(a.tabSize === undefined ? {} : { tabSize: num(a.tabSize, 1, 12) }),
    ...(a.color === undefined ? {} : { color: color(a.color) }),
  };
}

function readNamedStyles<T>(raw: unknown, appearance: (value: unknown) => T): NamedStyle<T>[] {
  if (!Array.isArray(raw) || raw.length > MAX_NAMED_STYLES) throw new Error("Catálogo de estilos inválido.");
  const ids = new Set<string>(), names = new Set<string>();
  return raw.map((value) => {
    const s = obj(value), id = styleId(s.id), name = str(s.name, MAX_STYLE_NAME).normalize("NFC").trim();
    const key = name.toLocaleLowerCase("pt-BR");
    if (!name || /[\x00-\x1f\x7f]/.test(name) || ids.has(id) || names.has(key))
      throw new Error("Estilo sem nome, inválido ou repetido.");
    ids.add(id);
    names.add(key);
    return { id, name, appearance: appearance(s.appearance) };
  });
}

function readWorksheetStyles(raw: unknown): WorksheetStyles {
  const s = obj(raw);
  return {
    ...(s.paragraphs === undefined ? {} : { paragraphs: readNamedStyles(s.paragraphs, readParagraphAppearance) }),
    ...(s.mathematics === undefined ? {} : { mathematics: readNamedStyles(s.mathematics, readMathAppearance) }),
    ...(s.paragraphDefault === undefined ? {} : { paragraphDefault: styleId(s.paragraphDefault) }),
    ...(s.mathDefault === undefined ? {} : { mathDefault: styleId(s.mathDefault) }),
    ...(s.background === undefined ? {} : { background: color(s.background) }),
  };
}

function readDecoration(raw: unknown): RegionDecoration {
  const d = obj(raw);
  return {
    ...(d.border === undefined ? {} : { border: color(d.border) }),
    ...(d.background === undefined ? {} : { background: color(d.background) }),
  };
}

function readNoteFormat(raw: unknown, text: string): NoteFormat {
  const f = obj(raw);
  if (f.version !== 1) throw new Error("Versão de formatação de texto incompatível.");
  text = normalizeText(text);
  const count = paragraphsOf(text).length;
  const list = (entries: unknown, max: number): unknown[] => {
    if (!Array.isArray(entries) || entries.length > max) throw new Error("Lista de formatação inválida.");
    return entries;
  };
  const indexes = new Set<number>();
  const paragraphs = f.paragraphs === undefined ? undefined : list(f.paragraphs, count).map((value): ParagraphFormat => {
    const p = obj(value), index = num(p.index, 0, count - 1);
    if (!Number.isInteger(index) || indexes.has(index) || (p.list !== undefined && p.list !== "bullet" && p.list !== "number"))
      throw new Error("Parágrafo ou lista inválida no arquivo.");
    indexes.add(index);
    return {
      index,
      ...(p.styleId === undefined ? {} : { styleId: styleId(p.styleId) }),
      ...(p.list === undefined ? {} : { list: p.list }),
      ...(p.local === undefined ? {} : { local: readParagraphAppearance(p.local) }),
    };
  }).sort((a, b) => a.index - b.index);
  let previous = 0;
  const marks = f.marks === undefined ? undefined : list(f.marks, text.length).map((value): TextSpan => {
    const m = obj(value), start = num(m.start, previous, text.length), end = num(m.end, start + 1, text.length);
    if (!Number.isInteger(start) || !Number.isInteger(end) || insideSurrogate(text, start) || insideSurrogate(text, end))
      throw new Error("Trecho formatado inválido no arquivo.");
    previous = end;
    return { start, end, ...readEmphasis(m) };
  });
  return { version: 1, ...(paragraphs ? { paragraphs } : {}), ...(marks ? { marks } : {}) };
}

function readModelInfo(value: unknown): ModelInfo {
  const m = obj(value), origin = obj(m.origin), view = obj(m.view);
  const id = str(origin.id, 100);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
      (origin.kind !== "calculation" && origin.kind !== "style"))
    throw new Error("Origem do modelo inválida.");
  if ((view.mode !== "free" && view.mode !== "limits" && view.mode !== "pages") ||
      typeof view.grid !== "boolean" || typeof view.outlines !== "boolean")
    throw new Error("Preferências de visualização do modelo inválidas.");
  if (!Array.isArray(m.keywords) || m.keywords.length > MODEL_LIMITS.keywordCount ||
      !Array.isArray(m.history) || m.history.length < 1 || m.history.length > MODEL_LIMITS.revisionCount)
    throw new Error("Palavras-chave ou histórico do modelo inválidos.");
  const history = m.history.map((entry) => {
    const r = obj(entry);
    return validateRevision({
      code: str(r.code, MODEL_LIMITS.code),
      date: str(r.date, 10),
      author: str(r.author, MODEL_LIMITS.author),
      summary: str(r.summary, MODEL_LIMITS.summary),
    });
  });
  if (new Set(history.map((entry) => entry.code)).size !== history.length)
    throw new Error("O histórico do modelo tem revisões repetidas.");
  const title = str(origin.title, MODEL_LIMITS.title).trim(),
    author = str(origin.author, MODEL_LIMITS.author).trim(),
    revision = str(origin.revision, MODEL_LIMITS.code).trim();
  if (!title || !author || !revision)
    throw new Error("A origem do modelo deve indicar título, autor e revisão.");
  return {
    origin: { id, title, kind: origin.kind, author, revision },
    description: str(m.description, MODEL_LIMITS.description),
    keywords: m.keywords.map((text) => str(text, MODEL_LIMITS.keyword)),
    assumptions: str(m.assumptions, MODEL_LIMITS.text),
    references: str(m.references, MODEL_LIMITS.text),
    instructions: str(m.instructions, MODEL_LIMITS.text),
    history,
    view: { mode: view.mode, grid: view.grid, outlines: view.outlines },
    ...(m.equationAppearance === undefined ? {} : { equationAppearance: readMathAppearance(m.equationAppearance) }),
  };
}

function readPlotSeries(raw: unknown) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PLOT_SERIES)
    throw new Error(`Informe de 1 a ${MAX_PLOT_SERIES} séries por gráfico.`);
  const ids = new Set<string>();
  return raw.map((value): PlotSeries => {
    const s = obj(value);
    const line = PLOT_LINES.find((line) => line === s.line);
    const marker = PLOT_MARKERS.find((marker) => marker === s.marker);
    if (
      !line ||
      !marker ||
      (line === "none" && marker === "none") ||
      typeof s.visible !== "boolean"
    )
      throw new Error("Estilo ou visibilidade inválidos na série.");
    const base = {
      id: uniqueId(s.id, ids),
      name: str(s.name, 80),
      line,
      marker,
      visible: s.visible,
    };
    if (s.source === "function")
      return {
        ...base,
        source: s.source,
        expression: str(s.expression),
        variable: str(s.variable, 64),
        start: str(s.start),
        end: str(s.end),
      };
    if (s.source === "vectors")
      return { ...base, source: s.source, x: str(s.x), y: str(s.y) };
    if (s.source === "columns") {
      const xColumn = str(s.xColumn, 100),
        yColumn = str(s.yColumn, 100);
      if (
        [xColumn, yColumn].some(
          (column) => column && !tableColumnIdentifier.test(column),
        )
      )
        throw new Error("Identificador de coluna inválido na série.");
      return { ...base, source: s.source, xColumn, yColumn };
    }
    throw new Error("Origem da série do gráfico desconhecida.");
  });
}

function readBlock(
  raw: unknown,
  ids: Set<string>,
  legacyStartY?: number,
): Block {
  const b = obj(raw);
  const legacy = legacyStartY !== undefined;
  const w = num(b.w, 90, legacy ? BODY_WIDTH : undefined);
  if (b.scratch !== undefined && typeof b.scratch !== "boolean")
    throw new Error("A marca de rascunho deve ser booleana.");
  const base = {
    ...(b.scratch === undefined ? {} : { scratch: b.scratch }),
    ...(b.decoration === undefined ? {} : { decoration: readDecoration(b.decoration) }),
    ...(b.anchor === undefined ? {} : { anchor: anchorName(str(b.anchor, MAX_ANCHOR_NAME)) }),
    ...(b.links === undefined ? {} : { links: readNavigationLinks(b.links, b.kind === "text") }),
    id: uniqueId(b.id, ids),
    x: num(b.x, 0, legacy ? BODY_WIDTH - w + 0.01 : undefined),
    y: num(b.y, 0, legacy ? BODY_HEIGHT : undefined) + (legacyStartY ?? 0),
    w,
    label: str(b.label, 180),
  };
  switch (b.kind) {
    case "equation": {
      if (typeof b.substitution !== "boolean" || !Number.isInteger(b.precision))
        throw new Error("Opções de equação inválidas.");
      if (
        b.product !== undefined &&
        b.product !== "dot" &&
        b.product !== "juxtaposed"
      )
        throw new Error("Apresentação do produto inválida.");
      if (b.sourceFormat !== undefined && b.sourceFormat !== "latex")
        throw new Error("Formato de rascunho desconhecido.");
      const appearance = b.appearance === undefined ? undefined : readMathAppearance(b.appearance);
      return {
        ...base,
        kind: b.kind,
        ...(appearance === undefined ? {} : { appearance }),
        ...(b.mathStyle === undefined ? {} : { mathStyle: styleId(b.mathStyle) }),
        ...(b.product === undefined ? {} : { product: b.product }),
        ...(b.sourceFormat === undefined
          ? {}
          : { sourceFormat: b.sourceFormat }),
        source: str(b.source),
        unit: str(b.unit, 100),
        precision: num(b.precision, 1, 12),
        ...(b.numberFormat === undefined ? {} : { numberFormat: readNumberFormat(b.numberFormat) }),
        substitution: b.substitution,
      };
    }
    case "text": {
      if (b.style !== "body" && b.style !== "heading")
        throw new Error("Estilo de texto inválido.");
      const text = str(b.text, MAX_NOTE_LENGTH);
      return {
        ...base,
        kind: b.kind,
        text,
        style: b.style,
        ...(b.formatting === undefined ? {} : { formatting: readNoteFormat(b.formatting, text) }),
      };
    }
    case "plot":
      return {
        ...base,
        kind: b.kind,
        expression: str(b.expression),
        variable: str(b.variable, 64),
        start: str(b.start),
        end: str(b.end),
        xUnit: str(b.xUnit, 100),
        yUnit: str(b.yUnit, 100),
        ...(b.series === undefined ? {} : { series: readPlotSeries(b.series) }),
      };
    case "image": {
      const src = str(b.src, 6 * 1024 * 1024);
      if (
        src &&
        !["sketch:beam", "sketch:oscillator"].includes(src) &&
        !validImage(src)
      )
        throw new Error("Imagem incorporada inválida.");
      return { ...base, kind: b.kind, src, height: num(b.height, 35, 500) };
    }
    case "table": {
      if (b.mode !== "input" && b.mode !== "result")
        throw new Error("Origem da tabela inválida.");
      if (!Array.isArray(b.columns) || b.columns.length < 1 || b.columns.length > MAX_TABLE_COLUMNS)
        throw new Error("Número de colunas da tabela inválido.");
      const columns = b.columns.map((raw) => {
        const column = obj(raw);
        const id = uniqueId(column.id, ids);
        if (!tableColumnIdentifier.test(id)) throw new Error("Identificador de coluna inválido.");
        return { id, title: str(column.title, 100), unit: str(column.unit, 100) };
      });
      if (!Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > MAX_TABLE_ROWS)
        throw new Error("Número de linhas da tabela inválido.");
      const rows = b.rows.map((row) => {
        if (!Array.isArray(row) || row.length !== columns.length)
          throw new Error("Cada linha da tabela deve ter uma célula por coluna.");
        return row.map((cell) => {
          const value = str(cell, MAX_CELL_LENGTH);
          if (/[\t\r\n]/.test(value)) throw new Error("Delimitador inválido na célula da tabela.");
          return value;
        });
      });
      return { ...base, kind: b.kind, mode: b.mode, target: str(b.target, 100), columns, rows };
    }
    case "summary": {
      const target = str(b.target, 100);
      return {
        ...base,
        kind: b.kind,
        target,
        ...(!target && b.missingTarget !== undefined
          ? { missingTarget: str(b.missingTarget, 100) }
          : {}),
      };
    }
    case "verification": {
      if (!isVerificationOperator(b.operator))
        throw new Error("Operador de verificação inválido no arquivo.");
      return {
        ...base,
        kind: b.kind,
        left: readVerificationOperand(b.left),
        operator: b.operator,
        right: readVerificationOperand(b.right),
      };
    }
    default:
      throw new Error("Tipo de região desconhecido.");
  }
}

function readPages(raw: unknown): unknown[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PAGES)
    throw new Error("Número de páginas inválido.");
  return raw;
}

function readBlocks(raw: unknown, alreadyRead = 0): unknown[] {
  if (!Array.isArray(raw) || alreadyRead + raw.length > MAX_BLOCKS)
    throw new Error("Lista de regiões inválida ou superior a 650 regiões.");
  return raw;
}

function migrateV1(d: Record<string, unknown>, ids: Set<string>) {
  const blocks: Block[] = [];
  const breaks = readPages(d.pages).map((raw, i): PageBreak => {
    const page = obj(raw);
    const id = uniqueId(page.id, ids);
    const name = str(page.name, 140);
    const startY = i * PAGE_HEIGHT;
    for (const b of readBlocks(page.blocks, blocks.length))
      blocks.push(readBlock(b, ids, startY));
    return { id, name, startY };
  });
  return {
    blocks,
    breaks,
    settings: { paper: "A4", orientation: "portrait" } as PrintSettings,
  };
}

export function readPrintSettings(raw: unknown): PrintSettings {
  const print = obj(raw);
  if (
    typeof print.paper !== "string" ||
    !Object.hasOwn(PAPER_FORMATS, print.paper) ||
    (print.orientation !== "portrait" && print.orientation !== "landscape")
  )
    throw new Error(
      "Configuração de impressão incompatível: escolha A4, A3 ou Carta e retrato ou paisagem.",
    );
  const settings: PrintSettings = {
    paper: print.paper as PaperName,
    orientation: print.orientation,
  };
  if (print.margins !== undefined) {
    const margins = obj(print.margins);
    settings.margins = {
      top: num(margins.top, 0),
      right: num(margins.right, 0),
      bottom: num(margins.bottom, 0),
      left: num(margins.left, 0),
    };
  }
  if (print.report !== undefined) {
    const rawReport = obj(print.report);
    const report: ReportIdentity = {};
    for (const key of [
      "project",
      "author",
      "revision",
      "footer",
      "firstHeading",
    ] as const) {
      if (rawReport[key] !== undefined) report[key] = str(rawReport[key], 180);
    }
    for (const key of ["firstDifferent", "fileName", "numbering"] as const) {
      const value = rawReport[key];
      if (value !== undefined) {
        if (typeof value !== "boolean")
          throw new Error("Opção de identificação inválida.");
        report[key] = value;
      }
    }
    if (rawReport.logo !== undefined) {
      const logo = str(rawReport.logo, 700000);
      if (!validImage(logo)) throw new Error("Identificação gráfica inválida.");
      report.logo = logo;
    }
    settings.report = report;
  }
  paperGeometry(settings);
  return settings;
}
function readV2(d: Record<string, unknown>, ids: Set<string>) {
  const print = obj(d.print);
  const settings = readPrintSettings(print);
  const breaks = readPages(print.breaks).map((raw): PageBreak => {
    const page = obj(raw);
    const startY = num(page.startY, 0);
    return { id: uniqueId(page.id, ids), name: str(page.name, 140), startY };
  });
  if (!validPageStarts(breaks))
    throw new Error(
      "As quebras de impressão devem começar em zero e estar em ordem crescente.",
    );
  const blocks = readBlocks(d.blocks).map((b) => readBlock(b, ids));
  return { blocks, breaks, settings };
}

function readJson(input: string) {
  if (
    input.length > MAX_FILE_BYTES ||
    new TextEncoder().encode(input).length > MAX_FILE_BYTES
  )
    throw new Error("O arquivo excede 16 MiB.");
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    throw new Error("O arquivo não contém JSON válido.");
  }
  return obj(data);
}

function readCustomUnits(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > MAX_CUSTOM_UNITS)
    throw new Error(`O cadastro deve ter até ${MAX_CUSTOM_UNITS} unidades.`);
  return raw.map(entry => {
    const row = obj(entry);
    if (typeof row.factor !== "number" || !Number.isFinite(row.factor))
      throw new Error("Fator de unidade inválido no arquivo.");
    return { symbol: str(row.symbol, MAX_UNIT_SYMBOL), factor: row.factor, reference: str(row.reference, MAX_UNIT_REFERENCE) };
  });
}

function readWorksheet(d: Record<string, unknown>): Worksheet {
  if (d.format !== "openstruct.mathstruct")
    throw new Error("Formato de arquivo incompatível com o MathStruct.");
  if (d.version !== 1 && d.version !== FORMAT_VERSION) {
    if (typeof d.version === "number" && d.version > FORMAT_VERSION)
      throw new Error(
        `Versão ${d.version} do arquivo incompatível. Atualize o MathStruct para abrir esta memória.`,
      );
    throw new Error("Versão do arquivo MathStruct inválida ou incompatível.");
  }
  const title = str(d.title, 140);
  const indexBase = d.indexBase === undefined ? DEFAULT_INDEX_BASE : d.indexBase;
  if (indexBase !== 0 && indexBase !== 1)
    throw new Error("A base dos índices precisa ser 0 ou 1.");
  const ids = new Set<string>();
  const { blocks, breaks, settings } =
    d.version === 1 ? migrateV1(d, ids) : readV2(d, ids);
  return {
    format: "openstruct.mathstruct",
    version: FORMAT_VERSION,
    documentId: d.documentId === undefined ? uid() : documentId(d.documentId),
    title,
    indexBase,
    ...(d.customUnits === undefined ? {} : { customUnits: readCustomUnits(d.customUnits) }),
    ...(d.modelInfo === undefined ? {} : { modelInfo: readModelInfo(d.modelInfo) }),
    ...(d.styles === undefined ? {} : { styles: readWorksheetStyles(d.styles) }),
    ...(d.numberFormat === undefined ? {} : { numberFormat: readNumberFormat(d.numberFormat) }),
    blocks,
    print: { ...settings, breaks },
  };
}

export function deserialize(input: string): Worksheet {
  return readWorksheet(readJson(input));
}

export function deserializeRegions(input: string): RegionTransfer {
  const d = readJson(input);
  // Earlier clipboards carried a v1 or v2 worksheet with just the selected regions.
  if (d.format === "openstruct.mathstruct") return readWorksheet(d);
  if (d.format !== REGION_FORMAT || d.version !== 1)
    throw new Error("Formato de seleção incompatível.");
  const ids = new Set<string>();
  return {
    documentId: documentId(d.documentId),
    blocks: readBlocks(d.blocks).map((b) => readBlock(b, ids)),
    ...(d.styles === undefined ? {} : { styles: readWorksheetStyles(d.styles) }),
  };
}

export function serialize(d: Worksheet) {
  const { names } = resolveUnits(d.customUnits);
  const blocks = d.blocks.map((b) =>
    b.kind === "equation"
      ? {
          ...b,
          syntax:
            b.sourceFormat === "latex" ? undefined : formulaSyntax(b.source, names),
        }
      : b,
  );
  return JSON.stringify({ ...d, blocks }, null, 2) + "\n";
}
export function fileName(title: string) {
  return (
    (title
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
      .replace(/[. ]+$/, "") || "memoria") + ".mathstruct"
  );
}
