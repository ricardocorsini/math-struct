import { UnitSettings } from "./UnitSettings";
import { version } from "../../package.json";
import { flushSync } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import {
  Activity,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CopyPlus,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Scan,
  FilePlus2,
  FileText,
  FolderOpen,
  Grid2X2,
  Hand,
  Shrink,
  LocateFixed,
  Image as ImageIcon,
  Link2,
  ListChecks,
  ListTree,
  ListX,
  Menu,
  Minus,
  PanelLeft,
  PanelRight,
  Plus,
  Printer,
  Redo2,
  Save,
  SquareFunction,
  Table2,
  Type,
  Undo2,
  X,
  ChartSpline,
} from "lucide-react";
import { spokenEquation } from "../core/engine";
import { isCalculated } from "../core/calculationPlan";
import { useCalculation } from "./useCalculation";
import { resolveUnits } from "../core/units";
import {
  deserialize,
  fileName,
  type RegionTransfer,
  MAX_FILE_BYTES,
  validImage,
} from "../core/file";
import {
  browserFolderFiles, chooseNativeWorksheet, isTauri, openNative, openNativeLink, openNativeWebLink,
  readBrowserWorksheet, saveDocument,
} from "../core/files";
import {
  anchorName, browserLinkMember, MAX_LINKS_PER_REGION, nativeLinkPath, relativeNativeLink,
  webDestination, type NavigationDestination, type NavigationLink,
} from "../core/navigation";
import {
  arrangePages,
  insertPrintBreak,
  movePrintBreak,
  removePrintBreak,
  blank,
  blockHeight,
  clamp,
  createBlock,
  MAX_BLOCKS,
  MAX_PAGES,
  ordered,
  pageIndexAt,
  placeBlock,
  projectPages,
  uid,
  validPageStarts,
  type Block,
  type BlockKind,
  type Point,
  type Worksheet,
} from "../core/model";
import { instantiateModel, type TemplateId } from "../data/templates";
import type { ModelView } from "../core/modelInfo";
import { ModelGallery, ModelSheet } from "./ModelGallery";
import { Inspector, kindName, WelcomeHints } from "./Inspector";
import { PrintOutput } from "./PrintOutput";
import type {
  EditField,
  EditTarget,
  EditorHandle,
  EditorDraft,
} from "./InlineEditor";
import { Paper, RegionLayer, type RegionProps } from "./Paper";
import { TableEditor } from "./TableEditor";
import { FreeCanvas, type FreeCanvasHandle } from "./FreeCanvas";
import { officePrintSettings } from "./ReportSettings";
import { PrintSettings } from "./PrintSettings";
import {
  paperGeometry,
  type PrintSettings as PaperSettings,
} from "../core/paper";
import type { Camera } from "./viewport";
import { LayoutTools } from "./LayoutTools";
import {
  alignRegions,
  alignToGuide,
  applyPositions,
  distributeRegions,
  verticalSpace,
  type Alignment,
  type Axis,
  type Guide,
  type LayoutResult,
  measureRegions,
  type RegionBox,
  type RulerUnit,
  type Position,
} from "./layout";
import { moveRegions } from "./selection";
import {
  copyRegions,
  readRegions,
  topLeft,
  writeRegions,
} from "./regionClipboard";
import { DraftRecovery } from "./DraftRecovery";
import { useDocument, type History } from "./useDocument";
import { LinkEditor, NavigationDialog, type LinkStatus } from "./NavigationLinks";
import { DocumentStyles } from "./DocumentStyles";
import { firstSectionTitle, reflowNoteFormat } from "../core/textFormat";
import { HelpCenter, type HelpRequest } from "./HelpCenter";
import { diagnosticHelp } from "../data/help";
import { instantiateWorkbook, lessonPlacement, lessonRegions } from "../data/workbooks";
import { verificationSides } from "../core/verification";
import { MIN_ZOOM, MAX_ZOOM, zoomPercent } from "./viewport";

type Modal = "templates" | "model" | "replace" | "units" | "styles" | null;
type BrowserLocation = { folder: ReturnType<typeof browserFolderFiles>; member: string };
type LinkPoint = { regionId: string; linkId: string };
type DocumentReturn = {
  history: History;
  saved: Worksheet;
  path: string | null;
  name: string | null;
  browser: BrowserLocation | null;
  view: ModelView;
  zoom: number;
  freeZoom: number;
};
type TrailEntry = LinkPoint & { document?: DocumentReturn };
type LeavingLink = LinkPoint & {
  destination: Exclude<NavigationDestination, { kind: "anchor" }>;
  busy?: boolean;
  error?: string;
};
type NavigationEditorState = { regionId: string; linkId?: string; initialText?: string; opener?: HTMLElement };
const modalTitles = {
  templates: "Novo a partir de modelo",
  model: "Ficha do modelo",
  replace: "Trocar de documento?",
  units: "Unidades do documento",
  styles: "Estilos da memória",
};
const instruments = [
  { kind: "equation", name: "Equação", Icon: SquareFunction },
  { kind: "text", name: "Texto", Icon: Type },
  { kind: "table", name: "Tabela", Icon: Table2 },
  { kind: "plot", name: "Gráfico", Icon: ChartSpline },
  { kind: "image", name: "Imagem", Icon: ImageIcon },
  { kind: "summary", name: "Vínculo", Icon: Link2 },
  { kind: "verification", name: "Verificação", Icon: ListChecks },
] as const;
function problem(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
function regionElement(id: string) {
  return document.querySelector<HTMLElement>('.editor-paper [data-region="' + CSS.escape(id) + '"]');
}
function isEditorEvent(e: Event) {
  return e
    .composedPath()
    .some(
      (n) =>
        n instanceof HTMLElement &&
        (["INPUT", "TEXTAREA", "SELECT", "MATH-FIELD"].includes(n.tagName) ||
          n.isContentEditable),
    );
}
async function readEmbeddedImage(file: File, maxBytes: number) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > maxBytes
  )
    throw new Error(
      "Escolha PNG, JPEG ou WebP com até " +
        (maxBytes === 524288 ? "512 KiB." : "4 MiB."),
    );
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Falha ao ler a imagem."));
    reader.readAsDataURL(file);
  });
  if (!validImage(url)) throw new Error("Imagem inválida.");
  const img = new globalThis.Image();
  img.src = url;
  await img.decode();
  return { url, img };
}

export function App() {
  const { history, dispatch, edit, draftStatus, drafts } = useDocument(),
    doc = history.doc;
  const [pageId, setPageId] = useState(doc.print.breaks[0].id),
    [selectionIds, setSelectionIds] = useState<string[]>([]),
    [insp, setInsp] = useState(false);
  const [viewMode, setViewMode] = useState<ModelView["mode"]>("free");
  const free = viewMode !== "pages";
  const freeCamera = useRef<Camera | null>(null);
  const [outputOpen, setOutputOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [breakLine, setBreakLine] = useState(400);
  const [hand, setHand] = useState(false);
  const [freeZoom, setFreeZoom] = useState(1);
  const [outlines, setOutlines] = useState(false);
  const [printing, setPrinting] = useState(
    () => window.matchMedia("print").matches,
  );
  const canvas = useRef<FreeCanvasHandle>(null);
  const [side, setSide] = useState(() => window.innerWidth >= 850),
    [grid, setGrid] = useState(false),
    [fileMenu, setFileMenu] = useState(false);
  const [calculationMenu, setCalculationMenu] = useState(false);
  const [modal, setModal] = useState<Modal>(null),
    [editSession, setEditSession] = useState<{
      target: EditTarget;
      values: EditorDraft;
    } | null>(null),
    [mark, setMark] = useState<Point | null>(null);
  const editor = editSession?.target;
  const [tableEditorId, setTableEditorId] = useState("");
  const tableEditor = doc.blocks.find((b) => b.id === tableEditorId && b.kind === "table");
  function setEditor(target: EditTarget | null) {
    if (target) {
      // A deferred return from the previous editor must not steal this focus.
      focusRequest.current++;
      drafts.noteInteraction();
      setHand(false);
    }
    setEditSession(target ? { target, values: {} } : null);
  }
  const [zoom, setZoom] = useState(1),
    [available, setAvailable] = useState(880),
    [notice, setNotice] = useState("");
  const [openedName, setOpenedName] = useState<string | null>(null);
  const [browserLocation, setBrowserLocation] = useState<BrowserLocation | null>(null);
  const [trail, setTrail] = useState<TrailEntry[]>([]);
  const [leavingLink, setLeavingLink] = useState<LeavingLink | null>(null);
  const [navigationEditor, setNavigationEditor] = useState<NavigationEditorState | null>(null);
  const [helpRequest, setHelpRequest] = useState<HelpRequest | null>(null);
  const helpOrigin = useRef<{ opener: HTMLElement | null; region?: string; session: number } | null>(null);
  const [linkFailures, setLinkFailures] = useState<Record<string, { path: string; reason: string }>>({});
  const linkRequest = useRef(0);
  const linkedFileInput = useRef<HTMLInputElement>(null);
  const linkedFolderInput = useRef<HTMLInputElement>(null);
  const reportFileName = openedName ?? fileName(doc.title);
  const logoRequest = useRef(0);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [rulers, setRulers] = useState(false);
  const [rulerUnit, setRulerUnit] = useState<RulerUnit>("px");
  const [guides, setGuides] = useState<Guide[]>([]);
  const [spaceLine, setSpaceLine] = useState(0);
  const [spaceAmount, setSpaceAmount] = useState("30");
  const [measureDoc, setMeasureDoc] = useState<Worksheet | null>(null);
  const measurement = useRef<HTMLDivElement>(null);
  const layoutBusy = useRef(false);
  const currentDoc = useRef(doc);
  const preparedView = useRef<Worksheet | null>(null);
  function applyModelView(view: ModelView) {
    setViewMode(view.mode);
    setGrid(view.grid);
    setOutlines(view.outlines);
  }
  useLayoutEffect(() => {
    // Restoring a local draft can replace the memory without going through reset().
    if (preparedView.current !== doc && doc.modelInfo) applyModelView(doc.modelInfo.view);
    preparedView.current = null;
  }, [doc.documentId]);
  const [spacePreview, setSpacePreview] = useState<{
    doc: Worksheet;
    positions: Position[];
    boxes: RegionBox[];
    overlaps: number;
    orderChanged: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    currentDoc.current = doc;
    setSpacePreview(null);
  }, [doc]);
  const pages = useMemo(
    () => projectPages(doc, reportFileName),
    [doc, reportFileName],
  );
  const geometry = pages[0].geometry;
  const page = pages.find((p) => p.id === pageId) ?? pages[0],
    pageIndex = pages.indexOf(page);
  const blocks = doc.blocks;
  const anchorBlocks = useMemo(() => ordered(blocks).filter((block) => block.anchor), [blocks]);
  const anchorsById = useMemo(() => new Map(anchorBlocks.map((block) => [block.id, block])), [anchorBlocks]);
  const viewBlocks = free ? blocks : page.blocks;
  const liveSelection = selectionIds.filter((id) =>
    blocks.some((b) => b.id === id),
  );
  const selection = liveSelection.at(-1) ?? "";
  const selected = blocks.find((b) => b.id === selection);
  function setSelection(id: string) {
    setSelectionIds(id ? [id] : []);
  }
  function selectMany(ids: string[]) {
    window.getSelection()?.removeAllRanges();
    setSelectionIds(ids);
    setMark(null);
    if (ids.length > 1) setInsp(false);
  }
  const arrowGesture = useRef<string | null>(null);
  const navigation = useMemo(
    () =>
      ordered(viewBlocks).filter(
        (b) =>
          free ||
          (b.kind === "text" && !!firstSectionTitle(b, doc.styles)) ||
          b.kind === "plot" ||
          b.kind === "table" ||
          b.kind === "verification" ||
          b.kind === "summary",
      ),
    [free, viewBlocks, doc.styles],
  );
  const session = useRef(0);
  const calculation = useCalculation(doc, session.current);
  const { results, stale } = calculation;
  const errors = [...results].filter(([id, r]) => r.error && !stale.has(id)).length;
  const speech = selected?.kind === "equation"
    ? `${stale.has(selected.id) && !selected.disabled ? "Cálculo desatualizado. " : ""}${spokenEquation(selected, results.get(selected.id))}` : "";
  const lastSpeech = useRef({ id: "", text: "" });
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const prior = lastSpeech.current;
    if (prior.id !== selection) setAnnouncement("");
    else if (speech && speech !== prior.text) setAnnouncement(speech);
    lastSpeech.current = { id: selection, text: speech };
  }, [selection, speech]);
  const stage = useRef<HTMLDivElement>(null),
    menu = useRef<HTMLDivElement>(null),
    calculationMenuElement = useRef<HTMLDivElement>(null),
    inputFile = useRef<HTMLInputElement>(null),
    inputImage = useRef<HTMLInputElement>(null);
  const imageTarget = useRef<string | null>(null),
    path = useRef<string | null>(null),
    saved = useRef<Worksheet>(doc);
  const saveInProgress = useRef(false);
  const focusRequest = useRef(0);
  const printOrigin = useRef<{ opener: HTMLElement | null; region: string; session: number } | null>(null);
  const deletion = useRef<{ region: string; before: Worksheet } | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const scale = free
    ? freeZoom
    : Math.max(
        0.24,
        Math.min(1, (available - (available < 580 ? 22 : 62)) / geometry.width),
      ) * zoom;
  const editorRef = useRef<EditorHandle>(null);
  const inspectorTimer = useRef<number | undefined>(undefined);
  function cancelPendingInspector() {
    window.clearTimeout(inspectorTimer.current);
  }
  useEffect(() => cancelPendingInspector, []);
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([e]) =>
      setAvailable(e.contentRect.width),
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [free]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 4800);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    if (!fileMenu && !calculationMenu) return;
    function close(e: globalThis.PointerEvent) {
      if (!menu.current?.contains(e.target as Node)) setFileMenu(false);
      if (!calculationMenuElement.current?.contains(e.target as Node)) setCalculationMenu(false);
    }
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [fileMenu, calculationMenu]);
  useEffect(() => {
    document.title = doc.title + " · MathStruct";
  }, [doc.title]);
  function renamePage(name: string) {
    edit(
      (d) => ({
        ...d,
        print: {
          ...d.print,
          breaks: d.print.breaks.map((p) =>
            p.id === page.id ? { ...p, name } : p,
          ),
        },
      }),
      "page-title",
    );
  }
  function updateId(id: string, patch: Partial<Block>, group?: string) {
    edit(
      (d) => {
        const before = d.blocks.find((b) => b.id === id);
        const applied = before?.kind === "text" && "text" in patch && typeof patch.text === "string" &&
          !Object.hasOwn(patch, "formatting")
          ? { ...patch, formatting: reflowNoteFormat(before.text, patch.text, before.formatting) }
          : patch;
        if (
          !before ||
          Object.entries(applied).every(
            ([key, v]) => Reflect.get(before, key) === v,
          )
        )
          return d;
        return {
          ...d,
          blocks: d.blocks.map((b) =>
            b === before ? ({ ...b, ...applied } as Block) : b,
          ),
        };
      },
      group ? id + "-" + group : undefined,
    );
    if (patch.y !== undefined)
      setPageId(doc.print.breaks[pageIndexAt(doc.print.breaks, patch.y)].id);
  }
  function choose(id: string, show = true, toggle = false, preserve = false) {
    cancelPendingInspector();
    dispatch({ type: "end" });
    if (toggle) {
      selectMany(
        liveSelection.includes(id)
          ? liveSelection.filter((v) => v !== id)
          : [...liveSelection, id],
      );
      return;
    }
    if (!preserve || !liveSelection.includes(id)) setSelection(id);
    setMark(null);
    if (show) {
      const group =
        preserve && liveSelection.includes(id) && liveSelection.length > 1;
      // The inspector may cover or move the region between the two clicks.
      if (preserve && !group && !insp)
        inspectorTimer.current = window.setTimeout(() => setInsp(true), 500);
      else setInsp(!group);
    }
    if (window.innerWidth < 850) setSide(false);
  }
  function pageTo(id: string) {
    setPageId(id);
    setSelection("");
    setMark(null);
    if (window.innerWidth < 850) setSide(false);
    stage.current?.scrollTo({ top: 0, left: 0 });
  }
  function revealRegion(point: Point) {
    // Opening the inspector can change the viewport during the same click.
    const documentSession = session.current;
    requestAnimationFrame(() => {
      if (session.current === documentSession) canvas.current?.reveal(point);
    });
  }
  function changeView(next: typeof viewMode) {
    if (next === viewMode || !commitEditor()) return;
    if (free) freeCamera.current = canvas.current?.camera() ?? null;
    setViewMode(next);
    setMark(null);
    if (selected)
      setPageId(doc.print.breaks[pageIndexAt(doc.print.breaks, selected.y)].id);
    const documentSession = session.current;
    requestAnimationFrame(() => {
      if (documentSession !== session.current) return;
      if (next !== "pages") {
        if (freeCamera.current) canvas.current?.restore(freeCamera.current);
        if (selected) revealRegion(selected);
      }
      if (selected)
        requestAnimationFrame(() => {
          if (documentSession !== session.current) return;
          const activePage = pages[pageIndexAt(doc.print.breaks, selected.y)];
          const element = document.querySelector<HTMLElement>(
            '.editor-paper [data-region="' + CSS.escape(selected.id) + '"]',
          );
          element?.focus({ preventScroll: true });
          if (
            next === "pages" &&
            selected.x + selected.w <= geometry.bodyWidth &&
            selected.y - activePage.startY < activePage.contentHeight
          )
            element?.scrollIntoView({ block: "nearest", inline: "nearest" });
        });
    });
  }
  function configurePaper(patch: Partial<PaperSettings>, group?: string) {
    try {
      paperGeometry({ ...currentDoc.current.print, ...patch });
      edit((d) => ({ ...d, print: { ...d.print, ...patch } }), group);
    } catch (e) {
      setNotice(problem(e));
    }
  }
  async function setReportLogo(file: File | null) {
    const request = ++logoRequest.current,
      origin = session.current;
    try {
      const logo = file
        ? (await readEmbeddedImage(file, 512 * 1024)).url
        : undefined;
      if (request !== logoRequest.current || origin !== session.current) return;
      configurePaper({ report: { ...currentDoc.current.print.report, logo } });
    } catch (e) {
      if (request === logoRequest.current && origin === session.current)
        setNotice(problem(e));
    }
  }
  function newDocument() {
    const next = blank();
    try {
      const preset = officePrintSettings();
      if (preset) Object.assign(next.print, preset);
    } catch {
      setNotice(
        "O padrão local não pôde ser carregado. Documento criado com papel A4.",
      );
    }
    reset(next);
  }
  function changeBreak(
    action: "insert" | "move" | "remove",
    id: string,
    y: number,
  ) {
    try {
      const next =
        action === "insert"
          ? insertPrintBreak(currentDoc.current, y)
          : action === "move"
            ? movePrintBreak(currentDoc.current, id, y)
            : removePrintBreak(currentDoc.current, id);
      edit(() => next);
      if (selected)
        setPageId(
          next.print.breaks[pageIndexAt(next.print.breaks, selected.y)].id,
        );
      return action === "insert"
        ? next.print.breaks.find((p) => p.startY === y)?.id
        : id;
    } catch (e) {
      setNotice(problem(e));
    }
  }
  function focusRegion(id: string, linkId?: string) {
    const origin = session.current, token = ++focusRequest.current;
    requestAnimationFrame(() => {
      if (origin !== session.current || token !== focusRequest.current) return;
      const block = currentDoc.current.blocks.find((b) => b.id === id);
      if (!block) return;
      canvas.current?.reveal(block);
      function place(attempt = 0) {
        if (origin !== session.current || token !== focusRequest.current) return;
        const target = regionElement(id);
        if (!target) {
          if (attempt < 2) requestAnimationFrame(() => place(attempt + 1));
          return;
        }
        if (!canvas.current) target.scrollIntoView({ block: "nearest", inline: "nearest" });
        const link = linkId ? target.querySelector<HTMLElement>('[data-navigation-link="' + CSS.escape(linkId) + '"]') : null;
        (link ?? target).focus({ preventScroll: true });
      }
      // The free canvas may need a render to mount the newly visible region.
      requestAnimationFrame(() => place());
    });
  }
  function focusSheet() {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".free-stage, .paged-stage")?.focus({ preventScroll: true });
    });
  }
  function jump(id: string, revealInFreeView = false, linkId?: string) {
    const current = currentDoc.current;
    const b = current.blocks.find((b) => b.id === id);
    if (!b) return;
    const index = pageIndexAt(current.print.breaks, b.y);
    const targetPage = pages[index];
    setPageId(current.print.breaks[index].id);
    choose(id);
    if (!free && (b.scratch || revealInFreeView || (targetPage &&
        (b.x >= targetPage.geometry.bodyWidth || b.y - targetPage.startY >= targetPage.contentHeight))))
      setViewMode("free");
    focusRegion(id, linkId);
  }
  function reset(
    next: Worksheet,
    location: string | null = null,
    options: {
      name?: string;
      recovered?: boolean;
      browser?: BrowserLocation | null;
      keepTrail?: boolean;
      restore?: DocumentReturn;
    } = {},
  ) {
    preparedView.current = next;
    setOpenedName(options.name ?? location?.split(/[\\/]/).pop() ?? null);
    cancelPendingInspector();
    session.current++;
    linkRequest.current++;
    setLeavingLink(null);
    setNavigationEditor(null);
    setHelpRequest(null);
    helpOrigin.current = null;
    setLinkFailures({});
    setBrowserLocation(options.browser ?? null);
    if (!options.keepTrail) setTrail([]);
    printOrigin.current = null;
    deletion.current = null;
    if (options.restore) applyModelView(options.restore.view);
    else if (next.modelInfo) applyModelView(next.modelInfo.view);
    else setViewMode("free");
    freeCamera.current = null;
    setPrintOpen(false);
    setOutputOpen(false);
    setTableEditorId("");
    setFreeZoom(options.restore?.freeZoom ?? 1);
    if (options.restore) setZoom(options.restore.zoom);
    setHand(false);
    setGuides([]);
    setSpacePreview(null);
    dispatch({ type: "reset", doc: next, restore: options.restore?.history });
    saved.current = options.restore?.saved ?? (options.recovered ? { ...next } : next);
    drafts.setRecoveryOpen(false);
    path.current = location;
    setPageId(next.print.breaks[0].id);
    setSelection("");
    setEditor(null);
    setMark(null);
    setInsp(false);
    setModal(null);
    stage.current?.scrollTo({ top: 0, left: 0 });
  }
  function replace(action: () => void) {
    setFileMenu(false);
    if (saved.current !== currentDoc.current) {
      pending.current = action;
      setModal("replace");
    } else action();
  }
  function linkKey(regionId: string, linkId: string) {
    return JSON.stringify([regionId, linkId]);
  }
  function navigationStatus(region: Block, link: NavigationLink): LinkStatus {
    const destination = link.destination;
    if (destination.kind === "anchor") {
      const target = anchorsById.get(destination.regionId)?.anchor;
      return target ? { target: "Âncora · " + target } : {
        target: "Âncora · " + (destination.hint || "sem destino"),
        broken: "A âncora não existe mais nesta memória.",
      };
    }
    if (destination.kind === "web") return { target: destination.url };
    const target = destination.path;
    const remembered = linkFailures[linkKey(region.id, link.id)];
    if (remembered?.path === target) return { target, broken: remembered.reason };
    if (browserLocation) {
      try {
        if (!browserLocation.folder.members.has(browserLinkMember(browserLocation.member, target)))
          return { target, broken: "Arquivo não encontrado na pasta selecionada." };
      } catch (e) { return { target, broken: problem(e) }; }
    }
    return { target };
  }
  function changeAnchor(regionId: string, value: string) {
    const name = anchorName(value);
    const before = currentDoc.current.blocks.find((b) => b.id === regionId)?.anchor;
    if (name === (before ?? "")) return;
    if (name && currentDoc.current.blocks.some((b) => b.id !== regionId && b.anchor === name))
      throw new Error("Já existe uma âncora com esse nome nesta memória.");
    edit((d) => ({
      ...d,
      blocks: d.blocks.map((block) => {
        const changed = block.id === regionId ? { ...block, anchor: name || undefined } : block;
        const hint = name || before;
        if (!hint || !changed.links?.some((link) => link.destination.kind === "anchor" &&
            link.destination.regionId === regionId)) return changed;
        return {
          ...changed,
          links: changed.links.map((link) => link.destination.kind === "anchor" &&
              link.destination.regionId === regionId
            ? { ...link, destination: { ...link.destination, hint } } : link),
        };
      }),
    }));
  }
  function startLinkEditor(regionId: string, linkId?: string, initialText?: string) {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    if (!commitEditor()) return;
    const block = currentDoc.current.blocks.find((b) => b.id === regionId);
    if (!block) return;
    if (!linkId && (block.links?.length ?? 0) >= MAX_LINKS_PER_REGION) {
      setNotice("Esta região já atingiu o limite de vínculos de navegação.");
      return;
    }
    setNavigationEditor({ regionId, linkId, initialText, opener });
  }
  function closeLinkEditor(savedLink?: string) {
    const editor = navigationEditor;
    setNavigationEditor(null);
    if (!editor) return;
    if (savedLink) { focusRegion(editor.regionId, savedLink); return; }
    const current = session.current;
    requestAnimationFrame(() => {
      if (current !== session.current) return;
      if (editor.opener?.isConnected && editor.opener !== document.body)
        editor.opener.focus({ preventScroll: true });
      if (document.activeElement !== editor.opener || editor.opener === document.body)
        focusRegion(editor.regionId, editor.linkId);
    });
  }
  function saveNavigationLink(link: NavigationLink) {
    if (!navigationEditor) return;
    const { regionId } = navigationEditor;
    const block = currentDoc.current.blocks.find((b) => b.id === regionId);
    if (!block) return;
    const links = block.links ?? [];
    updateId(regionId, { links: links.some((item) => item.id === link.id)
      ? links.map((item) => item.id === link.id ? link : item) : [...links, link] });
    clearLinkFailure(regionId, link.id);
    closeLinkEditor(link.id);
  }
  function clearLinkFailure(regionId: string, linkId: string) {
    setLinkFailures((failures) => {
      const key = linkKey(regionId, linkId);
      if (!failures[key]) return failures;
      const next = { ...failures };
      delete next[key];
      return next;
    });
  }
  function followNavigationLink(regionId: string, linkId: string) {
    if (!commitEditor()) return;
    const current = currentDoc.current;
    const region = current.blocks.find((b) => b.id === regionId);
    const destination = region?.links?.find((link) => link.id === linkId)?.destination;
    if (!destination) return;
    if (destination.kind === "anchor") {
      if (!current.blocks.some((b) => b.id === destination.regionId && b.anchor)) {
        startLinkEditor(regionId, linkId);
        return;
      }
      setTrail((prior) => [...prior, { regionId, linkId }]);
      jump(destination.regionId);
    } else setLeavingLink({ regionId, linkId, destination });
  }
  function closeLeavingLink(restore = true) {
    linkRequest.current++;
    const origin = leavingLink;
    setLeavingLink(null);
    if (origin && restore) focusRegion(origin.regionId, origin.linkId);
  }
  async function confirmNativeWebLink() {
    const visit = leavingLink;
    if (!visit || visit.destination.kind !== "web" || visit.busy) return;
    const request = ++linkRequest.current;
    setLeavingLink({ ...visit, busy: true, error: undefined });
    try {
      await openNativeWebLink(visit.destination.url);
      if (request === linkRequest.current) closeLeavingLink();
    } catch (e) {
      if (request === linkRequest.current) setLeavingLink({ ...visit, error: problem(e) });
    }
  }
  function goBackByLink() {
    const entry = trail.at(-1);
    if (!entry || !commitEditor()) return;
    const back = () => {
      setTrail((prior) => prior.slice(0, -1));
      if (entry.document) {
        const origin = entry.document;
        const savedDoc = origin.history.doc;
        const block = savedDoc.blocks.find((b) => b.id === entry.regionId);
        reset(savedDoc, origin.path, {
          name: origin.name ?? undefined, browser: origin.browser, restore: origin, keepTrail: true,
        });
        if (block) {
          const index = pageIndexAt(savedDoc.print.breaks, block.y);
          const targetPage = projectPages(savedDoc, origin.name ?? undefined)[index];
          if (block.scratch || block.x >= targetPage.geometry.bodyWidth ||
              block.y - targetPage.startY >= targetPage.contentHeight) setViewMode("free");
          setPageId(savedDoc.print.breaks[index].id);
          setSelection(block.id);
          focusRegion(block.id, entry.linkId);
        } else focusSheet();
      } else if (currentDoc.current.blocks.some((b) => b.id === entry.regionId)) {
        jump(entry.regionId, false, entry.linkId);
      } else {
        setSelection("");
        focusSheet();
      }
    };
    if (entry.document) replace(back);
    else back();
  }
  function useLinkedFolder(files: FileList | null) {
    if (!leavingLink || !files?.length) return;
    try {
      const folder = browserFolderFiles(files);
      const prior = browserLocation?.member;
      const candidates = [...folder.members.keys()].filter((member) => member.split("/").at(-1) === openedName);
      const member = prior && folder.members.has(prior) ? prior :
        candidates.length === 1 ? candidates[0] : undefined;
      if (!member) throw new Error("Selecione a pasta que contém a memória de origem. Se houver nomes repetidos, escolha uma pasta mais específica.");
      setBrowserLocation({ folder, member });
      clearLinkFailure(leavingLink.regionId, leavingLink.linkId);
      setLeavingLink({ ...leavingLink, error: undefined });
    } catch (e) {
      setLeavingLink({ ...leavingLink, error: problem(e) });
    }
  }
  async function openLinkedWorksheet(selectedFile?: File) {
    const visit = leavingLink;
    if (!visit || visit.destination.kind !== "file" || visit.busy) return;
    const relative = visit.destination.path;
    if (!isTauri() && !selectedFile && !browserLocation) {
      linkedFileInput.current?.click();
      return;
    }
    const request = ++linkRequest.current;
    const origin = session.current;
    const active = () => request === linkRequest.current && origin === session.current;
    setLeavingLink({ ...visit, error: undefined, busy: true });
    try {
      let target: { doc: Worksheet; path: string | null; name?: string; browser?: BrowserLocation };
      if (isTauri()) {
        if (!path.current) throw new Error("Abra ou salve a memória antes de seguir um vínculo para arquivo.");
        const result = await openNativeLink(path.current, relative);
        if (!result) return;
        target = result;
      } else if (selectedFile) {
        if (selectedFile.name !== relative.split("/").at(-1))
          throw new Error("O arquivo selecionado não corresponde ao destino. Use Reparar vínculo para escolher outro.");
        target = { doc: await readBrowserWorksheet(selectedFile), path: null, name: selectedFile.name };
      } else {
        const folder = browserLocation!.folder;
        const member = browserLinkMember(browserLocation!.member, relative);
        const file = folder.members.get(member);
        if (!file) throw new Error("Arquivo não encontrado na pasta selecionada.");
        target = { doc: await readBrowserWorksheet(file), path: null, name: file.name, browser: { folder, member } };
      }
      if (!active()) return;
      const snapshot: DocumentReturn = {
        history, saved: saved.current, path: path.current, name: openedName, browser: browserLocation,
        view: { mode: viewMode, grid, outlines }, zoom, freeZoom,
      };
      setTrail((prior) => [...prior, { regionId: visit.regionId, linkId: visit.linkId, document: snapshot }]);
      reset(target.doc, target.path, { name: target.name, browser: target.browser, keepTrail: true });
      focusSheet();
    } catch (e) {
      if (active()) {
        const reason = problem(e);
        setLinkFailures((failures) => ({ ...failures, [linkKey(visit.regionId, visit.linkId)]: { path: relative, reason } }));
        setLeavingLink({ ...visit, busy: false, error: reason });
      }
    } finally {
      if (active()) setLeavingLink((value) => value && { ...value, busy: false });
    }
  }
  function applyPageLayout(change: (d: Worksheet) => Worksheet) {
    const valid = (d: Worksheet) =>
      d.print.breaks.length <= MAX_PAGES &&
      validPageStarts(d.print.breaks) &&
      d.blocks.every((b) => b.y <= Number.MAX_SAFE_INTEGER);
    const next = change(doc);
    if (!valid(next)) {
      setNotice(
        "As novas posições das páginas excedem a precisão das coordenadas.",
      );
      return false;
    }
    edit((d) => {
      if (d === doc) return next;
      const updated = change(d);
      return valid(updated) ? updated : d;
    });
    return true;
  }
  function addPage(first?: Block, x = 0) {
    if (pages.length >= MAX_PAGES) {
      setNotice("Limite de 60 páginas atingido.");
      return false;
    }
    const id = uid();
    const added = applyPageLayout((d) => {
      const startY = projectPages(d, reportFileName).at(-1)!.endY;
      const next = {
        id,
        name: "Página " + (d.print.breaks.length + 1),
        startY,
      };
      return {
        ...d,
        print: { ...d.print, breaks: [...d.print.breaks, next] },
        blocks: first ? [...d.blocks, { ...first, x, y: startY }] : d.blocks,
      };
    });
    if (!added) return false;
    pageTo(id);
    setInsp(true);
    return true;
  }
  function orderPage(dir: number) {
    const target = pageIndex + dir;
    if (target < 0 || target >= pages.length) return;
    applyPageLayout((d) => {
      const reordered = projectPages(d, reportFileName);
      const index = reordered.findIndex((p) => p.id === page.id);
      if (index < 0 || !reordered[index + dir]) return d;
      reordered.splice(index + dir, 0, reordered.splice(index, 1)[0]);
      return arrangePages(d, reordered);
    });
  }
  function removePage() {
    if (pages.length < 2) return;
    const next = pages[pageIndex === 0 ? 1 : pageIndex - 1];
    if (
      applyPageLayout((d) =>
        arrangePages(
          d,
          projectPages(d, reportFileName).filter((p) => p.id !== page.id),
        ),
      )
    )
      pageTo(next.id);
  }
  function add(
    kind: BlockKind,
    point: Point | null = mark,
    extra: Partial<Block> = {},
    after?: Block,
  ) {
    if (doc.blocks.length >= MAX_BLOCKS) {
      setNotice("Limite de 650 regiões atingido.");
      return;
    }
    const start = after
      ? { x: after.x, y: after.y + blockHeight(after, doc.styles) + 12 }
      : (point ??
        (free ? canvas.current?.insertionPoint() : null) ?? {
          x: 0,
          y: page.startY,
        });
    const defaults = createBlock(kind, start.x, start.y);
    if (defaults.kind === "equation" && doc.modelInfo?.equationAppearance &&
        !doc.styles?.mathDefault && !doc.styles?.mathematics?.length)
      defaults.appearance = { ...doc.modelInfo.equationAppearance };
    const b = { ...defaults, ...extra } as Block;
    let placed = point
      ? b
      : placeBlock(
          viewBlocks,
          b,
          free
            ? undefined
            : Math.min(page.endY, page.startY + geometry.bodyHeight),
          doc.styles,
        );
    if (after && !free && !placed) {
      for (const next of pages.slice(pageIndex + 1)) {
        placed = placeBlock(
          next.blocks,
          { ...b, y: next.startY },
          Math.min(next.endY, next.startY + geometry.bodyHeight),
          doc.styles,
        );
        if (placed) break;
      }
    }
    if (placed) {
      const region = placed;
      edit((d) => ({ ...d, blocks: [...d.blocks, region] }));
      setPageId(doc.print.breaks[pageIndexAt(doc.print.breaks, placed.y)].id);
      if (free) revealRegion(placed);
    } else if (free) {
      setNotice(
        "Não há espaço nesta posição. Escolha outro ponto na área livre.",
      );
      return;
    } else if (!addPage(b, after?.x)) return;
    choose(b.id);
    if (b.kind === "equation" && !b.source)
      setEditor({ id: b.id, field: "source" });
    if (b.kind === "text")
      setEditor({ id: b.id, field: "text", range: [0, b.text.length] });
    if ((b.kind === "text" || b.kind === "equation") && window.innerWidth < 850)
      setInsp(false);
    return b.id;
  }
  function remove(fromKeyboard = false) {
    if (!liveSelection.length) return;
    const ids = new Set(liveSelection);
    const before = ordered(blocks);
    const at = before.findIndex((b) => b.id === selection);
    const next = before.slice(at + 1).find((b) => !ids.has(b.id)) ??
      before.slice(0, at).reverse().find((b) => !ids.has(b.id));
    if (fromKeyboard) deletion.current = { region: selection, before: doc };
    edit((d) => ({ ...d, blocks: d.blocks.filter((b) => !ids.has(b.id)) }));
    if (fromKeyboard && next) jump(next.id);
    else {
      setSelection("");
      if (fromKeyboard) focusSheet();
    }
  }
  function selectedRegions() {
    const ids = new Set(liveSelection);
    return blocks.filter((b) => ids.has(b.id));
  }
  function addCopies(source: RegionTransfer, at?: Point) {
    const copies = copyRegions(currentDoc.current, source, at);
    if (!copies.length) return copies;
    const first = topLeft(copies);
    // A second paste must see the new selection, position and capacity.
    flushSync(() => {
      edit((d) => ({ ...d, blocks: [...d.blocks, ...copies] }));
      selectMany(copies.map((b) => b.id));
      setPageId(doc.print.breaks[pageIndexAt(doc.print.breaks, first.y)].id);
    });
    if (free && !helpRequest) revealRegion(first);
    if (copies.some((b) =>
      (b.kind === "summary" && b.missingTarget) ||
      (b.kind === "verification" && verificationSides.some((side) => {
        const operand = b[side];
        return operand.mode === "result" && operand.missingTarget;
      })),
    ))
      setNotice("Há vínculos sem origem. Selecione a equação de origem no inspetor de cada vínculo.");
    return copies;
  }
  function insertCopies(source: RegionTransfer, at?: Point) {
    try { addCopies(source, at); } catch (error) { setNotice(problem(error)); }
  }
  function duplicate() {
    insertCopies({ documentId: doc.documentId, blocks: selectedRegions() });
  }
  function moveSelected(
    ids: readonly string[],
    dx: number,
    dy: number,
    group?: string,
  ) {
    edit((d) => moveRegions(d, ids, { x: dx, y: dy }), group);
  }
  async function measuredLayout(
    action: (boxes: RegionBox[], snapshot: Worksheet) => void,
  ) {
    if (layoutBusy.current) return;
    layoutBusy.current = true;
    const snapshot = doc;
    try {
      // Measure the same region renderer at scale 1, including offscreen regions.
      // This avoids estimates for wrapped text, MathLive and overflowing formulae.
      flushSync(() => setMeasureDoc(snapshot));
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (currentDoc.current !== snapshot) {
        setNotice(
          "A memória mudou durante a medição. Execute o comando novamente.",
        );
        return;
      }
      action(measureRegions(measurement.current!, snapshot), snapshot);
    } catch (e) {
      setNotice(problem(e));
    } finally {
      setMeasureDoc(null);
      layoutBusy.current = false;
    }
  }
  function applyLayout(plan: LayoutResult) {
    if (plan.error) {
      setNotice(plan.error);
      return;
    }
    const positions = plan.positions!;
    setSpacePreview(null);
    edit((d) => applyPositions(d, positions));
  }
  function organize(mode: Alignment | Axis | Guide, distribute = false) {
    void measuredLayout((boxes) => {
      const selected = boxes.filter((b) => liveSelection.includes(b.id));
      applyLayout(
        typeof mode === "object"
          ? alignToGuide(selected, mode)
          : distribute
            ? distributeRegions(selected, mode as Axis)
            : alignRegions(selected, mode as Alignment),
      );
    });
  }
  function changeSpace(remove: boolean) {
    const amount = Number(spaceAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice("Informe uma quantidade de espaço maior que zero.");
      return;
    }
    void measuredLayout((boxes, snapshot) => {
      const plan = verticalSpace(
        snapshot,
        boxes,
        spaceLine,
        remove ? -amount : amount,
      );
      if (plan.error) {
        setNotice(plan.error);
        return;
      }
      if (!remove) {
        applyLayout(plan);
        return;
      }
      const positions = plan.positions!;
      const moved = new Map(positions.map((p) => [p.id, p]));
      setSpacePreview({
        doc: snapshot,
        positions,
        boxes: boxes
          .filter((b) => moved.has(b.id))
          .map((b) => ({ ...b, ...moved.get(b.id)! })),
        overlaps: plan.overlaps ?? 0,
        orderChanged: plan.orderChanged ?? false,
      });
    });
  }
  function addGuide(axis: Axis) {
    const point = mark ??
      selected ??
      canvas.current?.insertionPoint() ?? { x: 0, y: page.startY };
    setGuides((g) => [...g, { id: uid(), axis, position: point[axis] }]);
  }
  function openEditor(id: string, field?: EditField, range?: [number, number]) {
    const b = viewBlocks.find((v) => v.id === id);
    if (!b) return;
    choose(id, false);
    if (b.kind === "table" && field !== "label") {
      setTableEditorId(id);
      return;
    }
    if (b.kind === "verification" && field !== "label") {
      setInsp(true);
      return;
    }
    if (window.innerWidth < 850) setInsp(false);
    if (free && freeZoom < 0.08) {
      canvas.current?.zoom("actual");
      revealRegion(b);
    }
    setEditor({
      id,
      field:
        field ??
        (b.kind === "equation"
          ? "source"
          : b.kind === "text"
            ? "text"
            : "label"),
      range,
    });
  }
  function finishEditor(patch?: EditorDraft, restoreFocus = true) {
    if (!editor) return;
    if (patch) updateId(editor.id, patch);
    setEditor(null);
    if (restoreFocus) focusRegion(editor.id);
  }
  function commitEditor() {
    if (!editorRef.current) return true;
    let ok = false;
    flushSync(() => {
      ok = editorRef.current?.apply() ?? true;
    });
    return ok;
  }
  function leaveEditor(e: SyntheticEvent) {
    if (!editorRef.current || !(e.target instanceof Element)) return;
    if (
      e.target.closest(".inline-editor, [data-keep-editor]") ||
      (e.type === "focus" && e.target.matches(".block.editing")) ||
      (e.nativeEvent instanceof MouseEvent && e.nativeEvent.button === 1)
    )
      return;
    if (!editorRef.current.apply(false)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  async function save(asCopy = false) {
    setFileMenu(false);
    if (saveInProgress.current || !commitEditor()) return;
    saveInProgress.current = true;
    const origin = session.current;
    try {
      const source = currentDoc.current;
      const snapshot = asCopy ? { ...source, documentId: uid() } : source;
      const reply = await saveDocument(snapshot, path.current, asCopy);
      if (reply.saved && origin === session.current) {
        path.current = reply.path;
        setOpenedName(
          reply.path?.split(/[\\/]/).pop() ?? fileName(snapshot.title),
        );
        saved.current = snapshot;
        if (asCopy) dispatch({ type: "saveAs", source, copy: snapshot });
        setNotice("Arquivo .mathstruct salvo.");
        // Local revision metadata must not block saving the portable file again.
        void drafts.markSaved(snapshot);
      }
    } catch (e) {
      setNotice(problem(e));
    } finally {
      saveInProgress.current = false;
    }
  }
  async function open() {
    if (!commitEditor()) return;
    setFileMenu(false);
    if (!isTauri()) {
      inputFile.current?.click();
      return;
    }
    try {
      const f = await openNative();
      if (f) replace(() => reset(f.doc, f.path));
    } catch (e) {
      setNotice(problem(e));
    }
  }
  async function readFile(file?: globalThis.File) {
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES)
        throw new Error("O arquivo excede 16 MiB.");
      const next = deserialize(await file.text());
      replace(() => reset(next, null, { name: file.name }));
    } catch (e) {
      setNotice(problem(e));
    }
  }
  function pickImage(id: string | null) {
    imageTarget.current = id;
    inputImage.current?.click();
  }
  async function readImage(file?: globalThis.File) {
    if (!file) return;
    const origin = session.current;
    const target = imageTarget.current;
    try {
      const { url, img } = await readEmbeddedImage(file, 4 * 1024 * 1024);
      if (session.current !== origin) return;
      if (target) updateId(target, { src: url });
      else
        add("image", mark, {
          src: url,
          height: clamp((300 * img.naturalHeight) / img.naturalWidth, 35, 500),
        });
    } catch (e) {
      setNotice(problem(e));
    }
  }
  useEffect(() => {
    const media = window.matchMedia("print");
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    const changed = () => setPrinting(media.matches);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    media.addEventListener("change", changed);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      media.removeEventListener("change", changed);
    };
  }, []);
  function openUnits() {
    if (!commitEditor()) return;
    setFileMenu(false);
    setModal("units");
  }
  function openHelp(request: HelpRequest = {}, region = selection) {
    const active = document.activeElement;
    if (!commitEditor()) return;
    focusRequest.current++;
    helpOrigin.current = {
      opener: active instanceof HTMLElement && active !== document.body ? active : null,
      region, session: session.current,
    };
    setFileMenu(false);
    setHelpRequest(request);
  }
  function openErrorHelp(id: string, message: string) {
    let root = results.get(id)?.diagnostic;
    while (root?.cause) root = root.cause;
    const diagnostic = root?.message ?? message;
    openHelp({ page: diagnosticHelp(diagnostic), diagnostic }, id);
  }
  function closeHelp(restoreFocus = true) {
    const origin = helpOrigin.current;
    helpOrigin.current = null;
    setHelpRequest(null);
    if (!restoreFocus || !origin) return;
    requestAnimationFrame(() => {
      if (origin.session !== session.current) return;
      if (origin.opener?.isConnected && origin.opener.getClientRects().length) {
        origin.opener.focus({ preventScroll: true });
        if (document.activeElement === origin.opener) return;
      }
      if (origin.region) focusRegion(origin.region);
      else focusSheet();
    });
  }
  function openWorkbookAsCopy(book: string, chapter?: string) {
    const next = instantiateWorkbook(book, chapter);
    closeHelp(false);
    replace(() => { reset(next); focusSheet(); });
  }
  function insertExample(chapter: string) {
    const example = lessonRegions(chapter);
    const copies = addCopies(example, lessonPlacement(currentDoc.current, example));
    closeHelp(false);
    if (copies.length) {
      jump(ordered(copies)[0].id);
      setNotice("Exemplo inserido após as regiões da memória.");
    }
  }
  function openStyles() {
    if (!commitEditor()) return;
    setFileMenu(false);
    setModal("styles");
  }
  function closeStyles() {
    setModal(null);
    if (selected) focusRegion(selected.id);
    else requestAnimationFrame(() => menu.current?.querySelector("button")?.focus());
  }
  function openModelDialog(kind: "templates" | "model") {
    if (!commitEditor()) return;
    setFileMenu(false);
    setModal(kind);
  }
  function recalculate(scope: "document" | "region" | "visible") {
    if (!commitEditor()) return;
    setCalculationMenu(false);
    if (scope === "document") {
      calculation.recalculate();
      return;
    }
    if (scope === "region") {
      if (selected && isCalculated(selected)) calculation.recalculate([selected.id]);
      return;
    }
    const paper = document.querySelector<HTMLElement>(".editor-paper");
    const viewport = paper?.closest(".stage")?.getBoundingClientRect();
    if (!paper || !viewport) return;
    const calculable = new Set(blocks.filter(isCalculated).map((block) => block.id));
    const ids = [...paper.querySelectorAll<HTMLElement>("[data-region]")].flatMap((element) => {
      const id = element.dataset.region!;
      if (!calculable.has(id)) return [];
      const rect = element.getBoundingClientRect();
      return rect.right > Math.max(0, viewport.left) && rect.left < Math.min(innerWidth, viewport.right) &&
        rect.bottom > Math.max(0, viewport.top) && rect.top < Math.min(innerHeight, viewport.bottom) ? [id] : [];
    });
    if (ids.length) calculation.recalculate(ids);
    else setNotice("Nenhuma região de cálculo está visível.");
  }
  function print() {
    if (outputOpen) return;
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    const region = opener?.closest<HTMLElement>(".editor-paper [data-region]")?.dataset.region ?? selection;
    if (!commitEditor()) return;
    printOrigin.current = { opener, region, session: session.current };
    setFileMenu(false);
    setOutputOpen(true);
  }
  function closePreview() {
    const origin = printOrigin.current;
    printOrigin.current = null;
    setOutputOpen(false);
    requestAnimationFrame(() => {
      if (!origin || origin.session !== session.current) return;
      if (origin.opener?.isConnected && origin.opener.getClientRects().length)
        origin.opener.focus({ preventScroll: true });
      if (origin.opener && document.activeElement === origin.opener) return;
      if (origin.region && currentDoc.current.blocks.some((b) => b.id === origin.region)) focusRegion(origin.region);
      else focusSheet();
    });
  }
  function closeInspector() {
    setInsp(false);
    if (selected) focusRegion(selected.id);
    else focusSheet();
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      const control = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase();
      const writing = isEditorEvent(e);
      if (e.defaultPrevented || e.isComposing) return;
      if (navigationEditor || leavingLink || helpRequest || modal === "styles") return;
      if (tableEditor && !(control && k === "s")) return;
      if (k === "escape") {
        if (calculationMenu) {
          setCalculationMenu(false);
          calculationMenuElement.current?.querySelector("button")?.focus();
          return;
        }
        if (editor) {
          finishEditor();
          return;
        }
        if (e.target instanceof HTMLElement && e.target.closest(".inspector")) {
          e.preventDefault();
          closeInspector();
          return;
        }
        setFileMenu(false);
        setModal(null);
        setEditor(null);
        setMark(null);
        setSelection("");
        setSpacePreview(null);
        dispatch({ type: "end" });
        arrowGesture.current = null;
        return;
      }
      if (modal) return;
      if (k === "f1" && !control && !e.altKey && !e.shiftKey && !editor && !writing && !outputOpen && !drafts.recoveryOpen) {
        e.preventDefault();
        const id = e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-region]")?.dataset.region ?? selection : selection;
        const error = results.get(id)?.error;
        if (error) openErrorHelp(id, error);
        else openHelp();
        return;
      }
      if (control && k === "s") {
        e.preventDefault();
        void save(e.shiftKey);
        return;
      }
      if (control && k === "o") {
        e.preventDefault();
        void open();
        return;
      }
      if (control && k === "p") {
        e.preventDefault();
        print();
        return;
      }
      if (e.altKey && !control && !e.shiftKey && e.code === "KeyI") {
        e.preventDefault();
        if (!commitEditor()) return;
        if (e.target instanceof HTMLElement && e.target.closest(".inspector")) closeInspector();
        else {
          focusRequest.current++;
          flushSync(() => setInsp(true));
          document.querySelector<HTMLElement>("#worksheet-inspector-title")?.focus();
        }
        return;
      }
      if (editor || writing) return;
      if (trail.length && e.altKey && !control && !e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        if (!e.repeat) goBackByLink();
        return;
      }
      if (selected && control && !e.altKey && !e.shiftKey && k === "k") {
        e.preventDefault();
        if (!e.repeat) startLinkEditor(selected.id);
        return;
      }
      if (e.altKey && !control && !e.shiftKey && (k === "pageup" || k === "pagedown")) {
        e.preventDefault();
        const rows = ordered(blocks);
        const index = rows.findIndex((b) => b.id === selection);
        const next = k === "pageup" ? rows[index < 0 ? rows.length - 1 : index - 1] : rows[index + 1];
        if (next) jump(next.id);
        return;
      }
      if (e.altKey && !control && !e.shiftKey && e.code === "KeyU") {
        const focused =
          e.target instanceof Element
            ? e.target.closest<HTMLElement>(".editor-paper [data-region]")
                ?.dataset.region
            : undefined;
        const equation = focused
          ? blocks.find((b) => b.id === focused)
          : selected;
        if (equation?.kind !== "equation") return;
        e.preventDefault();
        flushSync(() => choose(equation.id));
        const unit = document.querySelector<HTMLInputElement>(
          "#equation-output-unit",
        );
        unit?.focus();
        unit?.select();
        return;
      }
      if (e.altKey && !control && !e.shiftKey && k === "enter") {
        e.preventDefault();
        if (!e.repeat) add("equation");
        return;
      }
      if (free && control && !e.altKey && ["+", "=", "-", "0"].includes(k)) {
        e.preventDefault();
        canvas.current?.zoom(k === "0" ? "actual" : k === "-" ? "out" : "in");
        return;
      }
      const altDigit =
        e.altKey && !control ? e.code.replace(/^(Digit|Numpad)/, "") : "";
      if (free && (altDigit === "1" || altDigit === "2")) {
        e.preventDefault();
        if (altDigit === "1") canvas.current?.fit();
        else canvas.current?.returnToSelection();
        return;
      }
      if (control && (k === "z" || k === "y")) {
        e.preventDefault();
        const undo = k === "z" && !e.shiftKey;
        const removed = deletion.current;
        if (undo && removed && history.past.at(-1) === removed.before) {
          deletion.current = null;
          flushSync(() => dispatch({ type: "undo" }));
          jump(removed.region);
        } else dispatch({ type: undo ? "undo" : "redo" });
        return;
      }
      if (control && !e.altKey && k === "a") {
        e.preventDefault();
        selectMany(blocks.map((b) => b.id));
        return;
      }
      if (
        control &&
        !e.altKey &&
        !e.shiftKey &&
        k === "d" &&
        liveSelection.length &&
        window.getSelection()?.isCollapsed
      ) {
        e.preventDefault();
        if (!e.repeat) duplicate();
        return;
      }
      const directions: Record<string, Point> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      };
      if (
        !control &&
        !e.altKey &&
        directions[e.key] &&
        liveSelection.length &&
        window.getSelection()?.isCollapsed
      ) {
        e.preventDefault();
        arrowGesture.current ??= uid();
        const step = e.shiftKey ? 8 : 1;
        moveSelected(
          liveSelection,
          directions[e.key].x * step,
          directions[e.key].y * step,
          arrowGesture.current,
        );
        return;
      }
      if (
        (k === "delete" || k === "backspace") &&
        selected &&
        window.getSelection()?.isCollapsed
      ) {
        e.preventDefault();
        remove(true);
        return;
      }
    }
    function endArrows(e: Event) {
      if (e instanceof KeyboardEvent && !e.key.startsWith("Arrow")) return;
      arrowGesture.current = null;
      dispatch({ type: "end" });
    }
    window.addEventListener("keydown", keys);
    window.addEventListener("keyup", endArrows);
    window.addEventListener("blur", endArrows);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keyup", endArrows);
      window.removeEventListener("blur", endArrows);
    };
  });
  useEffect(() => {
    function copy(e: ClipboardEvent) {
      if (
        editor ||
        modal || helpRequest ||
        tableEditor ||
        isEditorEvent(e) ||
        e.defaultPrevented ||
        !window.getSelection()?.isCollapsed ||
        !e.clipboardData ||
        !liveSelection.length
      )
        return;
      e.preventDefault();
      try {
        writeRegions(e.clipboardData, doc, selectedRegions());
        if (e.type === "cut") remove();
      } catch (error) {
        setNotice(problem(error));
      }
    }
    function paste(e: ClipboardEvent) {
      if (
        editor ||
        modal || helpRequest ||
        tableEditor ||
        isEditorEvent(e) ||
        e.defaultPrevented ||
        !e.clipboardData
      )
        return;
      try {
        const source = readRegions(e.clipboardData);
        if (!source?.blocks.length) return;
        e.preventDefault();
        let at = mark;
        if (!at && liveSelection.length) {
          const corner = topLeft(selectedRegions());
          at = { x: corner.x + 16, y: corner.y + 16 };
        }
        if (
          !at &&
          (source.documentId !== doc.documentId ||
            (!free &&
              pageIndexAt(doc.print.breaks, topLeft(source.blocks).y) !==
                pageIndex))
        ) {
          at = (free && canvas.current?.insertionPoint()) || {
            x: 0,
            y: page.startY,
          };
        }
        insertCopies(source, at ?? undefined);
      } catch (error) {
        setNotice(problem(error));
      }
    }
    window.addEventListener("copy", copy);
    window.addEventListener("cut", copy);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", copy);
      window.removeEventListener("paste", paste);
    };
  });
  const chooseModel = (id: TemplateId) => {
    if (!commitEditor()) return;
    setModal(null);
    replace(() => reset(instantiateModel(id)));
  };
  const regionActions: RegionProps = {
    results,
    stale,
    symbolDocument: doc,
    styles: doc.styles,
    guides,
    rulers,
    rulerUnit,
    spaceLine: layoutOpen ? spaceLine : undefined,
    layoutPreview: spacePreview?.boxes,
    onGuideChange: (id, position) =>
      setGuides((g) => g.map((v) => (v.id === id ? { ...v, position } : v))),
    onGuideRemove: (id) => setGuides((g) => g.filter((v) => v.id !== id)),
    selected: selection,
    selection: liveSelection,
    selectionBlocks: blocks,
    onSelection: selectMany,
    onMoveGroup: (ids, dx, dy) => moveSelected(ids, dx, dy),
    grid,
    mark,
    scale,
    onSelect: (id, show, toggle) => choose(id, show, toggle, true),
    onRegionFocus: (id) => {
      if (!liveSelection.includes(id)) {
        focusRequest.current++;
        choose(id, false);
      }
    },
    onEdit: openEditor,
    onFollowLink: followNavigationLink,
    navigationStatus,
    editing: editSession
      ? {
          ...editSession,
          onDraft: (values) =>
            setEditSession((current) => current && { ...current, values }),
          editorRef,
          onApply: finishEditor,
          onLinkText: (regionId, text) => startLinkEditor(regionId, undefined, text),
          onNext: (linear) => {
            if (!selected) return;
            const id = add("equation", null, {}, selected);
            if (id) setEditor({ id, field: "source", linear });
          },
          onCancel: () => finishEditor(),
        }
      : undefined,
    onJump: jump,
    onErrorHelp: openErrorHelp,
    onMove: (id, x, y) => updateId(id, { x, y }),
    onResize: (id, w) => updateId(id, { w }),
    onMark: (p) => {
      setSelection("");
      setMark(p);
    },
    onInsert: (p, source = "") => {
      const id = add("equation", p, { source });
      if (id) setEditor({ id, field: "source" });
    },
  };
  const navigationBlock = navigationEditor && blocks.find((b) => b.id === navigationEditor.regionId);
  const editingLink = navigationBlock?.links?.find((link) => link.id === navigationEditor?.linkId);
  const leavingRegion = leavingLink && blocks.find((b) => b.id === leavingLink.regionId);
  const leavingDefinition = leavingRegion && leavingRegion.links?.find((link) => link.id === leavingLink?.linkId);
  const leavingStatus = leavingRegion && leavingDefinition ? navigationStatus(leavingRegion, leavingDefinition) : null;
  return (
    <div
      className="app"
      onPointerDownCapture={(e) => {
        cancelPendingInspector();
        leaveEditor(e);
      }}
      onKeyDownCapture={cancelPendingInspector}
      onClickCapture={leaveEditor}
      onFocusCapture={leaveEditor}
      onBlurCapture={() => dispatch({ type: "end" })}
    >
      <header className="app-header">
        <div className="brand">
          <img
            src={import.meta.env.BASE_URL + "mathstruct-pitagoras.webp"}
            alt=""
          />
          <span>
            Math<strong>Struct</strong>
          </span>
        </div>
        <span className="brand-divider" />
        <span className="ecosystem">OpenStruct</span>
        <div className="doc-tab">
          <FileText size={15} />
          <span>
            {doc.title}
            <span className="extension">.mathstruct</span>
          </span>
        </div>
        <div className="header-actions">
          <button className="save-button" onClick={() => void save()}>
            <Save size={15} />
            <span>Salvar</span>
          </button>
          <button
            className="primary"
            title="Imprimir as folhas A4 da vista Páginas"
            onClick={print}
          >
            <Printer size={16} />
            <span>Exportar PDF</span>
          </button>
        </div>
      </header>
      <nav className="toolbar" aria-label="Ferramentas da folha">
        <div className="file-menu" ref={menu}>
          <button
            className={fileMenu ? "active" : ""}
            onClick={() => setFileMenu(!fileMenu)}
            aria-expanded={fileMenu}
          >
            <Menu size={16} />
            Arquivo
            <ChevronDown size={12} />
          </button>
          {fileMenu && (
            <div className="dropdown">
              <button onClick={() => replace(newDocument)}>
                <FilePlus2 />
                Novo documento
              </button>
              <button onClick={() => void open()}>
                <FolderOpen />
                Abrir arquivo…
              </button>
              <button onClick={() => void save(true)}>
                <Save />
                Salvar como…
              </button>
              <button onClick={() => openModelDialog("templates")}>
                <BookOpen />
                Novo a partir de modelo…
              </button>
              {doc.modelInfo && (
                <button onClick={() => openModelDialog("model")}>
                  <FileText />
                  Ficha do modelo…
                </button>
              )}
              <button onClick={openUnits}>Unidades do documento…</button>
              <button onClick={openStyles}>Estilos da memória…</button>
              <button onClick={() => openHelp()}><CircleHelp /> Central de ajuda…</button>
              <button
                onClick={() => {
                  setFileMenu(false);
                  void drafts.show();
                }}
              >
                Rascunhos e revisões…
              </button>
              <button onClick={print}>
                <Printer />
                Imprimir / PDF
              </button>
            </div>
          )}
        </div>
        <div className="file-menu calculation-menu" ref={calculationMenuElement}>
          <button onClick={() => setCalculationMenu(!calculationMenu)} aria-expanded={calculationMenu}>
            <Activity size={16} /> Cálculo <ChevronDown size={12} />
          </button>
          {calculationMenu && (
            <div className="dropdown">
              <button aria-pressed={doc.calculationMode !== "manual"} onClick={() => {
                if (!commitEditor()) return;
                edit((d) => d.calculationMode === "manual" ? { ...d, calculationMode: undefined } : d);
                setCalculationMenu(false);
              }}>Cálculo automático</button>
              <button aria-pressed={doc.calculationMode === "manual"} onClick={() => {
                if (!commitEditor()) return;
                edit((d) => d.calculationMode === "manual" ? d : { ...d, calculationMode: "manual" });
                setCalculationMenu(false);
              }}>Cálculo manual</button>
              <button onClick={() => recalculate("region")} disabled={!selected || !isCalculated(selected)}>Recalcular região</button>
              <button onClick={() => recalculate("visible")}>Recalcular parte visível</button>
              <button onClick={() => recalculate("document")}>Recalcular documento</button>
            </div>
          )}
        </div>
        <i className="rule" />
        <div className="tool-pair">
          <button
            aria-label="Desfazer"
            title="Desfazer (Ctrl+Z)"
            disabled={!history.past.length}
            onClick={() => dispatch({ type: "undo" })}
          >
            <Undo2 size={16} />
          </button>
          <button
            aria-label="Refazer"
            title="Refazer (Ctrl+Shift+Z)"
            disabled={!history.future.length}
            onClick={() => dispatch({ type: "redo" })}
          >
            <Redo2 size={16} />
          </button>
          <button
            aria-label="Duplicar seleção"
            title="Duplicar seleção (Ctrl/⌘+D)"
            disabled={!liveSelection.length}
            onClick={duplicate}
          >
            <CopyPlus size={16} />
          </button>
          {trail.length > 0 && <button aria-label="Voltar pelo vínculo" title="Voltar pelo vínculo (Alt+←)"
            onClick={goBackByLink}><ArrowLeft size={17} /></button>}
        </div>
        <i className="rule" />
        {instruments.map(({ kind, name, Icon }) => (
          <button
            key={kind}
            title={"Inserir " + name.toLowerCase()}
            aria-label={"Inserir " + name.toLowerCase()}
            onClick={() => (kind === "image" ? pickImage(null) : add(kind))}
          >
            <Icon size={16} />
            <span>{name}</span>
          </button>
        ))}
        <div className="toolbar-end">
          <button
            aria-label="Alternar navegador"
            title="Navegador"
            className={side ? "on" : ""}
            onClick={() => setSide(!side)}
          >
            <PanelLeft size={16} />
          </button>
          <button
            aria-label="Alternar inspetor"
            title="Inspetor"
            className={insp ? "on" : ""}
            onClick={() => setInsp(!insp)}
          >
            <PanelRight size={16} />
          </button>
        </div>
      </nav>
      {drafts.warning && (
        <section className="draft-warning" aria-label="Aviso de rascunho">
          <span>{drafts.warning}</span>
          <button onClick={() => void save(true)}>Salvar uma cópia</button>
          <button onClick={() => void drafts.show()}>Revisar rascunhos</button>
          <button onClick={drafts.retry}>Tentar gravar novamente</button>
        </section>
      )}
      {drafts.recoveryOpen && (
        <DraftRecovery
          catalog={drafts.catalog}
          onClose={() => drafts.setRecoveryOpen(false)}
          onRecover={async (id) => {
            const recovered = await drafts.read(id);
            replace(() => {
              drafts.resume(recovered.doc.documentId, recovered.headId);
              reset(recovered.doc, null, { recovered: true });
            });
          }}
        />
      )}
      <main className="workspace">
        {side && (
          <aside className="sidebar">
            <div className="panel-head">
              <h2>
                <ListTree size={15} />
                Navegador
              </h2>
              <button
                className="icon"
                title="Ocultar navegador"
                aria-label="Ocultar navegador"
                onClick={() => setSide(false)}
              >
                <PanelLeft size={14} />
              </button>
            </div>
            <div className="nav-body">
              {!free && (
                <>
                  <div className="nav-section">
                    Páginas <span>{pages.length}</span>
                  </div>
                  <div className="page-list">
                    {pages.map((p, i) => (
                      <button
                        className={p.id === page.id ? "current" : ""}
                        key={p.id}
                        onClick={() => {
                          pageTo(p.id);
                          setInsp(true);
                        }}
                      >
                        <FileText size={15} />
                        <span>{p.name}</span>
                        <small>{String(i + 1).padStart(2, "0")}</small>
                      </button>
                    ))}
                  </div>
                  <WelcomeHints onNewPage={() => addPage()} />
                </>
              )}
              <div className={"nav-section" + (free ? "" : " outline-head")}>
                {free ? (
                  <>
                    Regiões <span>{blocks.length}</span>
                  </>
                ) : (
                  "Nesta página"
                )}
              </div>
              <div className="outline-list">
                {navigation.map((b) => {
                  const Icon = instruments.find(
                    (instrument) => instrument.kind === b.kind,
                  )!.Icon;
                  const name =
                    b.label ||
                    (b.kind === "text"
                      ? firstSectionTitle(b, doc.styles) ?? b.text
                      : b.kind === "equation"
                        ? b.source
                        : "") ||
                    kindName[b.kind];
                  return (
                    <button
                      key={b.id}
                      title={name}
                      onClick={() => jump(b.id)}
                      className={selection === b.id ? "current" : ""}
                    >
                      <Icon size={14} aria-hidden="true" />
                      <span>
                        {name}
                        {b.scratch && " · Rascunho"}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="nav-section outline-head">Modelos</div>
              <button
                className="example-link"
                onClick={() => chooseModel("viga-biapoiada")}
              >
                <BookOpen size={15} />
                Viga biapoiada
              </button>
              <button
                className="example-link"
                onClick={() => chooseModel("oscilador-amortecido")}
              >
                <Activity size={15} />
                Oscilador amortecido
              </button>
              {doc.modelInfo && (
                <button className="example-link" onClick={() => openModelDialog("model")}>
                  <FileText size={15} />
                  Ficha do modelo
                </button>
              )}
            </div>
            <button className="help-link" onClick={() => openHelp()}>
              <CircleHelp size={16} />
              Central de ajuda
              <ChevronRight size={13} />
            </button>
          </aside>
        )}
        <section className="desk">
          <div className="desk-bar">
            <div
              className="view-switch"
              role="group"
              aria-label="Vista do documento"
            >
              <button
                aria-pressed={viewMode === "free"}
                className={viewMode === "free" ? "active" : ""}
                onClick={() => changeView("free")}
              >
                Área livre
              </button>
              <button
                aria-pressed={viewMode === "limits"}
                className={viewMode === "limits" ? "active" : ""}
                onClick={() => changeView("limits")}
              >
                Limites
              </button>
              <button
                aria-pressed={viewMode === "pages"}
                className={viewMode === "pages" ? "active" : ""}
                onClick={() => changeView("pages")}
              >
                Páginas
              </button>
              {!free && (
                <span className="page-number">
                  {pageIndex + 1} / {pages.length}
                </span>
              )}
            </div>
            <button
              aria-label="Configurar impressão"
              aria-expanded={printOpen}
              className={printOpen ? "active" : ""}
              onClick={() => setPrintOpen((v) => !v)}
            >
              Papel e quebras
            </button>
            <button
              aria-label="Organizar regiões"
              aria-expanded={layoutOpen}
              className={layoutOpen ? "active" : ""}
              onClick={() => {
                setLayoutOpen((v) => !v);
                setSpacePreview(null);
              }}
            >
              Organizar
            </button>
            <div
              className="view-tools"
              data-keep-editor
              role="group"
              aria-label="Navegação e exibição"
            >
              {free && (
                <button
                  className={hand ? "active" : ""}
                  title="Ferramenta de mão · arrastar para navegar"
                  aria-label="Ferramenta de mão"
                  aria-pressed={hand}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (commitEditor()) setHand((value) => !value);
                  }}
                >
                  <Hand size={15} aria-hidden="true" />
                </button>
              )}
              {free && (
                <button
                  className={outlines ? "active" : ""}
                  title="Contornos das regiões"
                  aria-label="Alternar contornos das regiões"
                  aria-pressed={outlines}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setOutlines(!outlines)}
                >
                  <Scan size={15} />
                </button>
              )}
              <button
                className={grid ? "active" : ""}
                title="Grade"
                aria-label="Alternar grade"
                aria-pressed={grid}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setGrid(!grid)}
              >
                <Grid2X2 size={15} />
              </button>
              <i className="rule" />
              <button
                aria-label="Diminuir zoom"
                title="Diminuir zoom"
                disabled={free ? freeZoom <= MIN_ZOOM : zoom <= 0.6}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  free
                    ? canvas.current?.zoom("out")
                    : setZoom((z) =>
                        Math.max(0.6, Math.round((z - 0.1) * 10) / 10),
                      )
                }
              >
                <Minus size={14} />
              </button>
              {free ? (
                <span
                  className="zoom-level"
                  role="meter"
                  aria-label="Zoom atual"
                  aria-valuenow={freeZoom * 100}
                  aria-valuemin={0}
                  aria-valuemax={MAX_ZOOM * 100}
                  aria-valuetext={zoomPercent(freeZoom)}
                >
                  {zoomPercent(freeZoom)}
                </span>
              ) : (
                <button
                  className="zoom"
                  title="Ajustar à largura"
                  onClick={() => setZoom(1)}
                >
                  {Math.round(scale * 100)}%
                </button>
              )}
              <button
                aria-label="Aumentar zoom"
                title="Aumentar zoom"
                disabled={free ? freeZoom >= MAX_ZOOM : zoom >= 1.8}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  free
                    ? canvas.current?.zoom("in")
                    : setZoom((z) =>
                        Math.min(1.8, Math.round((z + 0.1) * 10) / 10),
                      )
                }
              >
                <Plus size={14} />
              </button>
              {free && (
                <>
                  <i className="rule" />
                  <button
                    className="actual-size"
                    aria-label="Restaurar zoom de 100%"
                    title="Tamanho real · 100% (Ctrl+0)"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => canvas.current?.zoom("actual")}
                  >
                    1:1
                  </button>
                  <button
                    aria-label="Enquadrar conteúdo"
                    title="Enquadrar conteúdo (Alt+1)"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => canvas.current?.fit()}
                  >
                    <Shrink size={15} aria-hidden="true" />
                  </button>
                  <button
                    aria-label="Voltar à seleção"
                    title="Voltar à seleção (Alt+2)"
                    disabled={!selected}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => canvas.current?.returnToSelection()}
                  >
                    <LocateFixed size={15} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </div>
          {printOpen && (
            <PrintSettings
              reportFileName={reportFileName}
              settings={doc.print}
              breaks={doc.print.breaks}
              line={breakLine}
              onLine={setBreakLine}
              onSettings={configurePaper}
              onLogo={setReportLogo}
              onNotice={setNotice}
              onBreak={changeBreak}
              onClose={() => setPrintOpen(false)}
            />
          )}
          {!free &&
            selected &&
            (selected.x + selected.w > geometry.bodyWidth ||
              selected.y + blockHeight(selected, doc.styles) >
                page.startY + page.contentHeight) && (
              <p className="print-overflow" aria-live="polite">
                A região ativa ultrapassa a área útil deste papel. Consulte os
                Limites ou ajuste o formato e as margens.
              </p>
            )}
          {layoutOpen && (
            <LayoutTools
              count={liveSelection.length}
              busy={!!measureDoc}
              unit={rulerUnit}
              rulers={rulers}
              guides={guides}
              line={spaceLine}
              amount={spaceAmount}
              mark={mark}
              onUnit={setRulerUnit}
              onRulers={setRulers}
              onAlign={(mode) => organize(mode)}
              onDistribute={(axis) => organize(axis, true)}
              onAddGuide={addGuide}
              onClearGuides={() => setGuides([])}
              onAlignGuide={(axis) => {
                const g = [...guides].reverse().find((g) => g.axis === axis);
                if (g) organize(g);
              }}
              onLine={(value) => {
                setSpaceLine(value);
                setSpacePreview(null);
              }}
              onAmount={(value) => {
                setSpaceAmount(value);
                setSpacePreview(null);
              }}
              onSpace={changeSpace}
              onClose={() => {
                setLayoutOpen(false);
                setSpacePreview(null);
              }}
            />
          )}
          {spacePreview && (
            <section
              className="space-preview"
              aria-label="Prévia da retirada de espaço"
            >
              <strong>Prévia da retirada de espaço</strong>
              <p>
                {spacePreview.positions.length} região(ões) serão deslocadas.{" "}
                {spacePreview.overlaps
                  ? `${spacePreview.overlaps} sobreposição(ões) entre regiões movidas e fixas.`
                  : "Nenhuma sobreposição entre regiões movidas e fixas."}{" "}
                {spacePreview.orderChanged
                  ? "A ordem de cálculo será alterada."
                  : "A ordem de cálculo será mantida."}
              </p>
              <details>
                <summary>Conferir posições</summary>
                <ul>
                  {spacePreview.positions.map((p) => (
                    <li key={p.id}>
                      {doc.blocks.find((b) => b.id === p.id)?.label || p.id}: Y{" "}
                      {doc.blocks.find((b) => b.id === p.id)?.y} → {p.y} px
                    </li>
                  ))}
                </ul>
              </details>
              <div className="layout-buttons">
                <button
                  onClick={() => {
                    if (spacePreview.doc === currentDoc.current)
                      applyLayout({ positions: spacePreview.positions });
                    else setSpacePreview(null);
                  }}
                >
                  Aplicar retirada
                </button>
                <button onClick={() => setSpacePreview(null)}>
                  Cancelar retirada
                </button>
              </div>
            </section>
          )}
          {free ? (
            <FreeCanvas
              key={session.current}
              ref={canvas}
              blocks={blocks}
              outlines={outlines}
              printPages={viewMode === "limits" ? pages : undefined}
              onBreakMove={(id, y) => changeBreak("move", id, y)}
              hand={hand}
              onScaleChange={setFreeZoom}
              {...regionActions}
            />
          ) : (
            <div className="stage paged-stage" ref={stage} role="region" aria-label="Área de cálculo paginada" tabIndex={0}>
              <div
                className="paper-frame editor-paper"
                style={{
                  width: geometry.width * scale,
                  height: geometry.height * scale,
                }}
              >
                <Paper
                  reportFileName={reportFileName}
                  doc={doc}
                  page={page}
                  index={pageIndex}
                  {...regionActions}
                />
              </div>
            </div>
          )}
        </section>
        {insp && (
          <Inspector
            doc={doc}
            page={page}
            paged={!free}
            block={
              selected && editSession?.target.id === selected.id
                ? { ...selected, ...editSession.values }
                : selected
            }
            pendingEquation={
              selected?.kind === "equation" &&
              editSession?.target.id === selected.id &&
              editSession.values.source !== undefined &&
              editSession.values.source !== selected.source
            }
            results={results}
            stale={stale}
            onRecalculate={() => recalculate("region")}
            update={(patch, g) => {
              if (!selected) return;
              updateId(selected.id, patch, g);
              if (free && (patch.x !== undefined || patch.y !== undefined))
                canvas.current?.reveal({
                  x: patch.x ?? selected.x,
                  y: patch.y ?? selected.y,
                });
            }}
            onOrder={orderPage}
            onRemovePage={removePage}
            onDoc={(title) => edit((d) => ({ ...d, title }), "document-title")}
            onUnits={openUnits}
            onIndexBase={(indexBase) => edit((d) => ({ ...d, indexBase }))}
            onPage={renamePage}
            onEdit={() => selected && openEditor(selected.id)}
            onImage={() => selected && pickImage(selected.id)}
            onDelete={() => remove()}
            onJump={jump}
            navigationStatus={navigationStatus}
            onAnchor={changeAnchor}
            onLinkEdit={startLinkEditor}
            onLinkRemove={(regionId, linkId) => {
              const links = currentDoc.current.blocks.find((b) => b.id === regionId)?.links?.filter((link) => link.id !== linkId);
              updateId(regionId, { links: links?.length ? links : undefined });
              clearLinkFailure(regionId, linkId);
              focusRegion(regionId);
            }}
            onDiagnosticJump={(id) => {
              if (commitEditor()) jump(id, true);
            }}
            onDiagnosticHelp={openErrorHelp}
            onClose={closeInspector}
            onSummary={(id) => {
              const linked = add("summary", null, {
                target: id,
                label: selected?.label || "Resultado vinculado",
              });
              if (linked) focusRegion(linked);
            }}
          />
        )}
      </main>
      <footer className="status">
        {calculation.status === "running" ? (
          <button className="calculation-status" onClick={calculation.cancel} aria-label="Cancelar cálculo">
            Calculando… · Cancelar
          </button>
        ) : calculation.status === "cancelled" ? (
          <span className="calculation-status" aria-live="polite">Cálculo cancelado</span>
        ) : calculation.status === "failed" ? (
          <span className="calculation-status" title={calculation.error} aria-live="polite">{calculation.error}</span>
        ) : stale.size ? (
          <span className="calculation-status" aria-live="polite">{stale.size} região(ões) para recalcular</span>
        ) : errors ? (
          <button
            className="bad-status"
            title="Rastrear erros de cálculo"
            onClick={() => {
              if (!commitEditor()) return;
              const id =
                [...results].find(([id, r]) => id === selection && r.error && !stale.has(id))?.[1].diagnostic?.regionId ??
                [...results].find(([id, r]) => r.error && !stale.has(id))?.[1].diagnostic?.regionId;
              if (id) jump(id, true);
            }}
          >
            <ListX size={14} /> {errors} região(ões) com erro
          </button>
        ) : (
          <span className="good-status">
            <CheckCircle2 size={14} /> Cálculos atualizados
          </span>
        )}
        {doc.calculationMode === "manual" && <span>Cálculo manual</span>}
        <span className="status-count">{viewBlocks.length} regiões</span>
        {liveSelection.length > 0 && (
          <span aria-live="polite" aria-label="Seleção de regiões">
            {liveSelection.length} região(ões) selecionada(s)
          </span>
        )}
        <span className="draft-status">{draftStatus}</span>
        <span>v{version}</span>
      </footer>
      <div className="screen-reader-only" aria-live="polite" aria-atomic="true" data-calculation-announcement>
        {announcement}
      </div>
      <input
        type="file"
        className="hidden"
        aria-label="Abrir documento MathStruct"
        ref={inputFile}
        accept=".mathstruct,.json"
        onChange={(e) => {
          void readFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {navigationBlock && navigationEditor && (
        <LinkEditor key={navigationBlock.id + ":" + (navigationEditor.linkId ?? "")}
          block={navigationBlock} link={editingLink} anchors={anchorBlocks} initialText={navigationEditor.initialText}
          onClose={() => closeLinkEditor()} onSave={saveNavigationLink}
          onPick={isTauri() ? async () => {
            const base = path.current;
            if (!base) throw new Error("Abra ou salve esta memória para escolher um arquivo relativo.");
            const previous = editingLink?.destination;
            const picked = await chooseNativeWorksheet(previous?.kind === "file" ? nativeLinkPath(base, previous.path) : base);
            return picked ? relativeNativeLink(base, picked) : null;
          } : undefined} />
      )}
      {leavingLink && (
        <NavigationDialog title={leavingLink.destination.kind === "web" ? "Abrir endereço externo?" : "Abrir outra memória?"}
          onClose={() => closeLeavingLink()}>
          {leavingLink.destination.kind === "web" ? <>
            <p className="link-destination">{leavingLink.destination.url}</p>
            <p>O endereço será aberto fora desta memória. Sua edição permanece aqui.</p>
            {leavingLink.error && <p className="error" role="alert">{leavingLink.error}</p>}
            <div className="dialog-actions">
              <button type="button" onClick={() => closeLeavingLink()}>Cancelar</button>
              {isTauri() ? <button className="primary" type="button" disabled={leavingLink.busy}
                onClick={() => void confirmNativeWebLink()}>Abrir endereço</button> :
              <a className="primary navigation-open-url" href={webDestination(leavingLink.destination.url)}
                target="_blank" rel="noopener noreferrer"
                onClick={() => requestAnimationFrame(() => closeLeavingLink())}>Abrir endereço</a>}
            </div>
          </> : <>
            <p className="link-destination">{leavingLink.destination.path}</p>
            <p>O caminho é relativo à memória atual. Você pode voltar ao vínculo sem perder sua edição de origem.</p>
            {!isTauri() && <>
              <p className="hint">{browserLocation
                ? "Pasta selecionada · " + browserLocation.folder.name
                : "Selecione a pasta das memórias ou escolha o arquivo de destino manualmente."}</p>
              <input ref={linkedFolderInput} type="file" multiple
                {...{ webkitdirectory: "" }} className="hidden" aria-label="Pasta das memórias"
                onChange={(e) => { useLinkedFolder(e.target.files); e.target.value = ""; }} />
              <input ref={linkedFileInput} type="file" accept=".mathstruct"
                className="hidden" aria-label="Arquivo do vínculo"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void openLinkedWorksheet(file); e.target.value = ""; }} />
              <div className="navigation-actions">
                <button type="button" disabled={leavingLink.busy}
                  onClick={() => linkedFolderInput.current?.click()}>Selecionar pasta</button>
                <button type="button" disabled={leavingLink.busy}
                  onClick={() => linkedFileInput.current?.click()}>Escolher arquivo manualmente</button>
              </div>
            </>}
            {(leavingLink.error || leavingStatus?.broken) && <p className="error" role="alert">
              {leavingStatus?.broken ? "Vínculo rompido. " : ""}{leavingLink.error ?? leavingStatus?.broken}
            </p>}
            <div className="dialog-actions">
              <button type="button" disabled={leavingLink.busy} onClick={() => {
                closeLeavingLink(false);
                startLinkEditor(leavingLink.regionId, leavingLink.linkId);
              }}>Reparar vínculo</button>
              <button className="primary" type="button" disabled={leavingLink.busy}
                onClick={() => void openLinkedWorksheet()}>Abrir memória</button>
            </div>
          </>}
        </NavigationDialog>
      )}
      <input
        type="file"
        className="hidden"
        aria-label="Carregar imagem"
        ref={inputImage}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          void readImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {tableEditor?.kind === "table" && (
        <TableEditor
          key={tableEditor.id}
          table={tableEditor}
          unitRegistry={resolveUnits(doc.customUnits)}
          result={results.get(tableEditor.id)?.table}
          error={results.get(tableEditor.id)?.error}
          update={(patch, group) => updateId(tableEditor.id, patch, group)}
          onHistory={(redo) => dispatch({ type: redo ? "redo" : "undo" })}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onClose={() => setTableEditorId("")}
        />
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
          <button aria-label="Fechar aviso" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {modal === "styles" && (
        <DocumentStyles styles={doc.styles} onClose={closeStyles} onApply={(styles) => {
          edit((before) => JSON.stringify(before.styles ?? {}) === JSON.stringify(styles) ? before : { ...before, styles });
          closeStyles();
        }} />
      )}
      {helpRequest && (
        <HelpCenter request={helpRequest} onClose={() => closeHelp()} onOpen={openWorkbookAsCopy}
          onInsert={insertExample} />
      )}
      {modal && modal !== "styles" && (
        <div
          className="scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={modal === "replace" ? "Trocar documento" : modalTitles[modal]}
            className={"dialog" + (modal === "templates" || modal === "model" ? " model-dialog" : "")}
          >
            <div className="dialog-title">
              <h2>{modalTitles[modal]}</h2>
              <button aria-label="Fechar" onClick={() => setModal(null)} autoFocus={modal === "templates" || modal === "model"}>
                <X size={18} />
              </button>
            </div>
            {modal === "units" ? (
              <UnitSettings definitions={doc.customUnits ?? []} onClose={() => setModal(null)} onApply={customUnits => {
                edit(d => ({ ...d, customUnits: customUnits.length ? customUnits : undefined }));
                setModal(null);
              }} />
            ) : modal === "templates" ? (
              <ModelGallery onUse={chooseModel} />
            ) : modal === "model" ? (
              doc.modelInfo && (
                <ModelSheet
                  key={doc.documentId}
                  info={doc.modelInfo}
                  currentView={{ mode: viewMode, grid, outlines }}
                  onChange={(modelInfo, group) => edit((d) => ({ ...d, modelInfo }), group)}
                />
              )
            ) : modal === "replace" ? (
              <>
                <p>
                  Há alterações desde o último arquivo salvo. Ao trocar de
                  documento, a edição atual continuará disponível nas revisões
                  locais se a gravação automática tiver sido concluída.
                </p>
                <div className="dialog-actions">
                  <button autoFocus onClick={() => setModal(null)}>
                    Continuar editando
                  </button>
                  <button
                    className="primary"
                    onClick={() => {
                      setModal(null);
                      pending.current?.();
                      pending.current = null;
                    }}
                  >
                    Trocar documento
                  </button>
                </div>
              </>
            ) : null}
          </section>
        </div>
      )}
      {measureDoc && (
        <div
          className="layout-measure"
          aria-hidden="true"
          inert
          ref={measurement}
        >
          <RegionLayer
            className="measurement-regions"
            origin={{ x: 0, y: 0 }}
            blocks={measureDoc.blocks}
            styles={measureDoc.styles}
            results={results}
            stale={stale}
            onFollowLink={() => {}}
            navigationStatus={navigationStatus}
          />
        </div>
      )}
      <PrintOutput
        reportFileName={reportFileName}
        key={doc.documentId}
        doc={doc}
        results={results}
        stale={stale}
        printing={printing}
        open={outputOpen}
        onApply={(position) => {
          applyLayout({ positions: [position] });
          closePreview();
        }}
        onInspect={(id) => {
          printOrigin.current = null;
          setOutputOpen(false);
          jump(id, true);
        }}
        onClose={closePreview}
      />
    </div>
  );
}
