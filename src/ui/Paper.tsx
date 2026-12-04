import {
  useContext,
  useEffect,
  useId,
  useState,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  ArrowUpRight,
  CircleHelp,
  GripVertical,
  MoveHorizontal,
  Sigma,
  TriangleAlert,
} from "lucide-react";
import {
  blockHeight,
  noteText,
  ordered,
  clamp,
  type Worksheet,
  type Sheet,
  type Block,
  type Equation,
  type MathAppearance,
  type Point,
} from "../core/model";
import { symbolDescription } from "./SymbolTools";
import { identityHeader, reportLines } from "../core/paper";
import type { PrintTile } from "../core/printPlan";
import { LayoutOverlay } from "./LayoutOverlay";
import type { Guide, RegionBox, RulerUnit } from "./layout";
import type { Bounds } from "./viewport";
import { calculationNotice } from "./calculationNotice";
import { groupDelta, intersects } from "./selection";
import { branchLabel, spokenEquation, texValue, type Result } from "../core/engine";
import { Chart, PlotLegend, Sketch } from "./Graphics";
import { MathView, PrintMath, VisualEditor } from "./MathView";
import { TablePreview } from "./TableEditor";
import { RootReportView } from "./RootReport";
import { LinearSystemReportView } from "./LinearSystemReport";
import { VerificationView } from "./VerificationView";
import { inlineLinks } from "../core/navigation";
import { resolveMathAppearance, type WorksheetStyles } from "../core/textFormat";
import { AnchorBadge, LinkButton, NoteContent, type LinkAction, type LinkStatusFor } from "./NavigationLinks";
import {
  TextEditor,
  textRange,
  type EditField,
  type ActiveEditor,
} from "./InlineEditor";

export interface RegionProps {
  symbolDocument?: Worksheet;
  styles?: WorksheetStyles;
  results: Map<string, Result>;
  stale?: ReadonlySet<string>;
  grid?: boolean;
  selected?: string;
  selection?: readonly string[];
  selectionBlocks?: readonly Block[];
  onSelection?: (ids: string[]) => void;
  guides?: readonly Guide[];
  rulerUnit?: RulerUnit;
  rulers?: boolean;
  layoutViewport?: Bounds;
  spaceLine?: number;
  layoutPreview?: readonly RegionBox[];
  onGuideChange?: (id: string, position: number) => void;
  onGuideRemove?: (id: string) => void;
  onMoveGroup?: (ids: readonly string[], dx: number, dy: number) => void;
  scale?: number;
  mark?: Point | null;
  onSelect?: (id: string, showInspector?: boolean, toggle?: boolean) => void;
  onRegionFocus?: (id: string) => void;
  editing?: ActiveEditor;
  onEdit?: (id: string, field?: EditField, range?: [number, number]) => void;
  onMove?: (id: string, x: number, y: number) => void;
  onResize?: (id: string, width: number) => void;
  onMark?: (p: Point) => void;
  onInsert?: (p: Point, source?: string) => void;
  onJump?: (id: string) => void;
  onErrorHelp?: (id: string, message: string) => void;
  onFollowLink?: LinkAction;
  navigationStatus?: LinkStatusFor;
}
interface Props extends RegionProps {
  reportFileName: string;
  modelAppendix?: { lines: string[]; total: number };
  projection?: { tile: PrintTile; scale: number; total: number };
  doc: Worksheet;
  page: Sheet;
  index: number;
}
function EqView({ b, r, speech, appearance, stale }: {
  b: Equation; r?: Result; speech?: string; appearance?: MathAppearance; stale: boolean;
}) {
  const printing = useContext(PrintMath);
  if (!b.source)
    return <span className="empty-equation">Digite uma equação</span>;
  const rhs = b.source.split(/::=|[≔≡]|:=/)[1]?.trim() ?? "";
  const literal =
    /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?(?:\s+(@?[\p{L}][\p{L}\d]*(?:\^-?\d+)?(?:\s*[/*·]\s*@?[\p{L}][\p{L}\d]*(?:\^-?\d+)?)*)|$)$/u.exec(
      rhs,
    );
  const cleanUnit = (u: string) => u.replace(/[@\s]/g, "").replaceAll("·", "*");
  const compact = Boolean(
    r?.name &&
    !stale &&
    !r.evaluate &&
    literal &&
    !r.dependencies.size &&
    !b.substitution &&
    (!b.unit || cleanUnit(literal[1] ?? "") === cleanUnit(b.unit)),
  );
  const valueLatex = r?.collectionLatex ??
    (r?.number === undefined ? "" : texValue(r.number, r.unit ?? "", b.precision));
  const description = [speech ?? spokenEquation(b, r), r?.symbols.map(symbolDescription).join("; ")]
    .filter(Boolean).join(" ");
  return (
    <>
      <div
        className={
          b.source.length > 75 ? "formula-line long-formula" : "formula-line"
        }
        role="math"
        aria-description={description}
        aria-label={
          b.source + (r?.display ? (r.evaluate ? " " : " = ") + r.display : "")
        }
      >
        {!stale && printing && r?.printTerms ? (
          r.printTerms.map((term, i) => (
            <MathView key={i} latex={term} appearance={appearance} />
          ))
        ) : !stale && r?.latex ? (
          <MathView latex={r.latex} appearance={appearance} />
        ) : (
          <code>{b.source}</code>
        )}
        {r?.display && !compact && (
          <>
            {!printing && <span className="equals">=</span>}
            <strong className="numeric-result">
              <MathView
                appearance={appearance}
                latex={
                  (printing ? "=" : "") +
                  valueLatex
                }
              />
            </strong>
          </>
        )}
      </div>
      {!!r?.branches?.length && (
        <p className="case-selection">
          {r.branches.length === 1 ? "Ramo usado" : "Ramos usados"} · {r.branches.map(branchLabel).join(", ")}
        </p>
      )}
      {!r?.error && r?.roots?.map((report, i) => (
        <RootReportView key={i} report={report} presentation={printing ? "print" : "sheet"} />
      ))}
      {!r?.error && r?.systems?.map((report, i) => (
        <LinearSystemReportView key={i} report={report} presentation={printing ? "print" : "sheet"} />
      ))}
      {!stale && r?.substitution && (
        <div className="substituted">
          {printing && r.printSubstitution ? (
            <>
              {r.printSubstitution.map((term, i) => (
                <MathView key={i} latex={term} appearance={appearance} />
              ))}
              <MathView
                appearance={appearance}
                latex={"=" + valueLatex}
              />
            </>
          ) : (
            <MathView
              appearance={appearance}
              latex={
                r.substitution +
                " = " +
                valueLatex
              }
            />
          )}
        </div>
      )}
    </>
  );
}
export function RegionLayer({
  className,
  projected = false,
  blocks,
  styles,
  origin,
  results,
  stale,
  selected,
  selection = selected ? [selected] : [],
  selectionBlocks = blocks,
  onSelection,
  guides = [],
  rulerUnit = "px",
  rulers = false,
  layoutViewport,
  spaceLine,
  layoutPreview,
  onGuideChange,
  onGuideRemove,
  onMoveGroup,
  grid,
  scale = 1,
  mark,
  onSelect,
  onRegionFocus,
  onEdit,
  editing,
  onMove,
  onResize,
  onMark,
  onInsert,
  onJump,
  onErrorHelp,
  onFollowLink,
  navigationStatus,
  symbolDocument,
}: RegionProps & {
  className: string;
  projected?: boolean;
  blocks: readonly Block[];
  origin: Point;
}) {
  // Scale logical coordinates before the browser clamps very distant CSS positions.
  const factor = projected ? scale : 1;
  const printMath = useContext(PrintMath);
  const layerId = useId();
  const compact = projected && !printMath && scale < 0.08;
  const body = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const cleanup = useRef<(() => void) | null>(null);
  const [marquee, setMarquee] = useState<{ start: Point; end: Point } | null>(
    null,
  );
  useEffect(() => () => cleanup.current?.(), []);
  const space = useRef({ origin, scale });
  useLayoutEffect(() => {
    space.current = { origin, scale };
  }, [origin, scale]);
  function point(e: { clientX: number; clientY: number }): Point {
    const { origin, scale } = space.current;
    const rect = body.current!.getBoundingClientRect();
    return {
      x: origin.x + (e.clientX - rect.left) / scale,
      y: origin.y + (e.clientY - rect.top) / scale,
    };
  }
  function align(value: number, min = 0) {
    return clamp(
      grid ? Math.round(value / 8) * 8 : value,
      min,
      Number.MAX_SAFE_INTEGER,
    );
  }
  function insertionPoint(e: { clientX: number; clientY: number }) {
    const p = point(e);
    return { x: align(p.x), y: align(p.y) };
  }
  function gesture(
    e: PointerEvent<HTMLButtonElement>,
    b: Block,
    action: "move" | "resize",
  ) {
    if (!e.isPrimary || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const handle = e.currentTarget,
      el = handle.closest(".block") as HTMLElement;
    const stage = el.closest<HTMLElement>(".free-stage");
    const editingResize = action === "resize" && editing?.target.id === b.id;
    if (!editingResize) {
      el.focus({ preventScroll: true });
      window.getSelection()?.removeAllRanges();
    }
    const start = point(e);
    let pointer = { clientX: e.clientX, clientY: e.clientY };
    let frame = 0;
    let x = b.x,
      y = b.y,
      width = b.w;
    const originalWidth = el.style.width;
    const members =
      action === "move" && selection.includes(b.id)
        ? selectionBlocks.filter((v) => selection.includes(v.id))
        : [b];
    const memberIds = new Set(members.map((v) => v.id));
    const elements = new Set<HTMLElement>();
    if (!editingResize) onSelect?.(b.id, false);
    suppressClick.current = true;
    let delta = { x: 0, y: 0 };
    handle.setPointerCapture(e.pointerId);
    function preview() {
      const p = point(pointer);
      const dx = p.x - start.x,
        dy = p.y - start.y;
      if (action === "resize") {
        width = dx === 0 ? b.w : align(b.w + dx, 90);
        el.style.width = width + "px";
      } else {
        delta = groupDelta(members, {
          x: dx === 0 ? 0 : align(b.x + dx) - b.x,
          y: dy === 0 ? 0 : align(b.y + dy) - b.y,
        });
        x = b.x + delta.x;
        y = b.y + delta.y;
        for (const element of body.current?.querySelectorAll<HTMLElement>(
          "[data-region]",
        ) ?? []) {
          if (!memberIds.has(element.dataset.region!)) continue;
          elements.add(element);
          const f = compact ? factor : 1;
          element.style.transform = `translate(${delta.x * f}px, ${delta.y * f}px)`;
        }
      }
    }
    function scrollAtEdge() {
      frame = 0;
      if (!stage || !handle.isConnected) return;
      const rect = stage.getBoundingClientRect();
      const step = (v: number, low: number, high: number) => {
        if (v < low + 28) return -Math.min(14, Math.ceil((low + 28 - v) / 3));
        if (v > high - 28) return Math.min(14, Math.ceil((v - high + 28) / 3));
        return 0;
      };
      const dx = step(
        pointer.clientX,
        rect.left,
        rect.left + stage.clientWidth,
      );
      const dy =
        action === "move"
          ? step(pointer.clientY, rect.top, rect.top + stage.clientHeight)
          : 0;
      if (!dx && !dy) return;
      stage.scrollBy(dx, dy);
      preview();
      frame = requestAnimationFrame(scrollAtEdge);
    }
    function move(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      pointer = ev;
      preview();
      if (stage && !frame) frame = requestAnimationFrame(scrollAtEdge);
    }
    function finish(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(frame);
      if (ev.type === "pointerup") {
        pointer = ev;
        preview();
      }
      handle.removeEventListener("lostpointercapture", finish);
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", cancel, true);
      cleanup.current = null;
      for (const element of elements) element.style.transform = "";
      el.style.width = originalWidth;
      if (ev.type === "pointerup") {
        if (width !== b.w) onResize?.(b.id, width);
        if (x !== b.x || y !== b.y) {
          if (onMoveGroup)
            onMoveGroup(
              members.map((v) => v.id),
              delta.x,
              delta.y,
            );
          else onMove?.(b.id, x, y);
        }
      }
    }
    function cancel(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      if (editingResize) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      finish(
        new globalThis.PointerEvent("pointercancel", {
          pointerId: e.pointerId,
        }),
      );
      if (handle.hasPointerCapture(e.pointerId))
        handle.releasePointerCapture(e.pointerId);
    }
    cleanup.current = () =>
      finish(
        new globalThis.PointerEvent("pointercancel", {
          pointerId: e.pointerId,
        }),
      );
    window.addEventListener("keydown", cancel, true);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
  }
  function startSelection(e: PointerEvent<HTMLDivElement>) {
    if (
      e.target !== e.currentTarget ||
      !onSelection ||
      !e.isPrimary ||
      e.button !== 0
    )
      return;
    e.preventDefault();
    const layer = e.currentTarget;
    layer.focus({ preventScroll: true });
    window.getSelection()?.removeAllRanges();
    const start = point(e);
    const initial = e.shiftKey || e.ctrlKey || e.metaKey ? [...selection] : [];
    let moved = false;
    let end = start;
    let pointer = { clientX: e.clientX, clientY: e.clientY };
    let frame = 0;
    const stage = layer.closest<HTMLElement>(".stage");
    layer.setPointerCapture(e.pointerId);
    function preview() {
      end = point(pointer);
      if (Math.hypot(end.x - start.x, end.y - start.y) * scale > 3)
        moved = true;
      if (moved) setMarquee({ start, end });
    }
    function scroll() {
      frame = 0;
      if (!stage || !moved) return;
      const rect = stage.getBoundingClientRect();
      const step = (v: number, low: number, high: number) =>
        v < low + 28
          ? -Math.min(14, Math.ceil((low + 28 - v) / 3))
          : v > high - 28
            ? Math.min(14, Math.ceil((v - high + 28) / 3))
            : 0;
      const dx = step(
        pointer.clientX,
        rect.left,
        rect.left + stage.clientWidth,
      );
      const dy = step(pointer.clientY, rect.top, rect.top + stage.clientHeight);
      if (!dx && !dy) return;
      stage.scrollBy(dx, dy);
      preview();
      frame = requestAnimationFrame(scroll);
    }
    function move(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      pointer = ev;
      preview();
      if (!frame) frame = requestAnimationFrame(scroll);
    }
    function finish(ev: globalThis.PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(frame);
      layer.removeEventListener("pointermove", move);
      layer.removeEventListener("pointerup", finish);
      layer.removeEventListener("pointercancel", finish);
      layer.removeEventListener("lostpointercapture", finish);
      window.removeEventListener("keydown", cancel);
      cleanup.current = null;
      setMarquee(null);
      if (!moved || ev.type !== "pointerup") {
        if (moved) suppressClick.current = true;
        return;
      }
      pointer = ev;
      preview();
      setMarquee(null);
      suppressClick.current = true;
      const rect = {
        left: Math.min(start.x, end.x),
        right: Math.max(start.x, end.x),
        top: Math.min(start.y, end.y),
        bottom: Math.max(start.y, end.y),
      };
      const included = selectionBlocks
        .filter((b) => {
          const el = layer.querySelector<HTMLElement>(
            '[data-region="' + CSS.escape(b.id) + '"]',
          );
          const w =
            el && !el.classList.contains("overview-region")
              ? el.offsetWidth
              : b.w;
          const h =
            el && !el.classList.contains("overview-region")
              ? el.offsetHeight
              : blockHeight(b, styles);
          return intersects(rect, {
            left: b.x,
            top: b.y,
            right: b.x + w,
            bottom: b.y + h,
          });
        })
        .map((b) => b.id);
      onSelection?.([...new Set([...initial, ...included])]);
    }
    function cancel(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      moved = true; // suppress the click following cancellation
      finish(
        new globalThis.PointerEvent("pointercancel", {
          pointerId: e.pointerId,
        }),
      );
      if (layer.hasPointerCapture(e.pointerId))
        layer.releasePointerCapture(e.pointerId);
    }
    cleanup.current = () =>
      finish(
        new globalThis.PointerEvent("pointercancel", {
          pointerId: e.pointerId,
        }),
      );
    window.addEventListener("keydown", cancel);
    layer.addEventListener("pointermove", move);
    layer.addEventListener("pointerup", finish);
    layer.addEventListener("pointercancel", finish);
    layer.addEventListener("lostpointercapture", finish);
  }
  return (
    <div
      className={className}
      tabIndex={onMark ? -1 : undefined}
      onKeyDown={(e) => {
        if (
          e.target !== e.currentTarget ||
          !mark ||
          !onInsert ||
          e.nativeEvent.isComposing ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey
        )
          return;
        if (e.key === "Enter" || e.key.length === 1) {
          e.preventDefault();
          onInsert(mark, e.key === "Enter" ? "" : e.key);
        }
      }}
      ref={body}
      onPointerDownCapture={() => {
        suppressClick.current = false;
      }}
      onPointerDown={startSelection}
      onClickCapture={(e) => {
        if (suppressClick.current) {
          suppressClick.current = false;
          e.stopPropagation();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && onMark) {
          e.currentTarget.focus({ preventScroll: true });
          onMark(insertionPoint(e));
        }
      }}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onInsert?.(insertionPoint(e));
      }}
    >
      {layoutViewport && (
        <LayoutOverlay
          origin={origin}
          viewport={layoutViewport}
          factor={factor}
          scale={scale}
          unit={rulerUnit}
          rulers={rulers}
          guides={guides}
          line={spaceLine}
          preview={layoutPreview}
          point={point}
          onGuideChange={onGuideChange}
          onGuideRemove={onGuideRemove}
        />
      )}
      {marquee && (
        <div
          className="selection-marquee"
          aria-hidden="true"
          style={{
            left:
              (Math.min(marquee.start.x, marquee.end.x) - origin.x) * factor,
            top: (Math.min(marquee.start.y, marquee.end.y) - origin.y) * factor,
            width: Math.abs(marquee.end.x - marquee.start.x) * factor,
            height: Math.abs(marquee.end.y - marquee.start.y) * factor,
          }}
        />
      )}
      {mark && (
        <i
          className="insertion"
          style={{
            left: (mark.x - origin.x) * factor,
            top: (mark.y - origin.y) * factor,
          }}
        />
      )}
      {(onSelect || printMath ? ordered(blocks) : blocks).map((b, index) => {
        const reading = results.get(b.id),
          outdated = stale?.has(b.id) ?? false,
          r = b.kind === "equation" && b.disabled && !reading?.disabled ? undefined : reading,
          ref = b.kind === "summary" ? results.get(b.target) : undefined;
        const calculation = calculationNotice(b, outdated, r ?? ref);
        const active = editing?.target.id === b.id ? editing : undefined;
        const appearance = b.kind === "equation" ? resolveMathAppearance(b, styles) : undefined;
        const overview = compact && !active;
        const canFollow = !active && !!onFollowLink && !!navigationStatus;
        const placed = canFollow && b.kind === "text" && b.links ? inlineLinks(noteText(b.text), b.links) : [];
        const attachments = canFollow && b.links?.filter((link) => !placed.some((item) => item.link.id === link.id));
        const regionName = b.label || (b.kind === "text" ? b.text :
          b.kind === "equation" ? "Equação" : b.kind === "verification" ? "Verificação" : b.kind);
        const speech = onSelect && b.kind === "equation"
          ? [calculation, spokenEquation(b, r)].filter(Boolean).join(". ") : undefined;
        const descriptionId = speech && !active ? `${layerId}-fala-${index}` : undefined;
        const scratchMessage = b.scratch ? "Rascunho omitido do relatório" : undefined;
        const label =
          active?.target.field === "label" ? (
            <TextEditor {...active} block={b} />
          ) : null;
        return (
          <div
            key={b.id}
            data-region={b.id}
            tabIndex={onSelect ? 0 : undefined}
            role={onSelect ? "group" : undefined}
            aria-label={regionName}
            aria-describedby={descriptionId}
            aria-description={descriptionId ? undefined : scratchMessage}
            className={`block b-${b.kind} ${overview ? "overview-region" : ""} ${active ? "editing" : ""} ${selection.includes(b.id) ? "selected" : ""} ${r?.error ? "invalid" : ""}`}
            style={{
              ...(appearance?.size
                ? { "--math-size": appearance.size + "px" }
                : {}),
              backgroundColor: b.decoration?.background,
              boxShadow: b.decoration?.border ? `inset 0 0 0 1px ${b.decoration.border}` : undefined,
              left: (b.x - origin.x) * factor,
              top: (b.y - origin.y) * factor,
              width: overview ? Math.max(6, b.w * factor) : b.w,
              height: overview
                ? Math.max(4, blockHeight(b, styles) * factor)
                : undefined,
              scale: projected && !overview ? scale : undefined,
            }}
            onFocus={(e) => {
              if ((e.target === e.currentTarget || e.target.matches("button[data-navigation-link]")) &&
                  e.target.matches(":focus-visible"))
                onRegionFocus?.(b.id);
            }}
            onClick={(e) => {
              e.stopPropagation();
              const selection = window.getSelection();
              onSelect?.(
                b.id,
                e.detail < 2 &&
                  !(
                    selection &&
                    !selection.isCollapsed &&
                    e.currentTarget.contains(selection.anchorNode)
                  ),
                e.shiftKey || e.ctrlKey || e.metaKey,
              );
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const element = e.target as Element;
              if (element.closest("button")) return;
              const field = element.closest<HTMLElement>("[data-edit-field]");
              onEdit?.(
                b.id,
                field?.dataset.editField as EditField | undefined,
                field ? textRange(field) : undefined,
              );
            }}
            onKeyDown={(e) => {
              if (
                e.target === e.currentTarget &&
                e.key === "Enter" &&
                !e.altKey
              ) {
                e.preventDefault();
                onEdit?.(
                  b.id,
                  e.shiftKey && b.kind !== "text" ? "label" : undefined,
                );
              }
            }}
          >
            {descriptionId && (
              <span id={descriptionId} hidden>{speech}{scratchMessage && " " + scratchMessage}</span>
            )}
            {!overview && (
              <>
                {b.scratch && <span className="scratch-label">Rascunho</span>}
                {canFollow && b.anchor && <AnchorBadge name={b.anchor} />}
                {onMove && (
                  <button
                    className="drag"
                    tabIndex={-1}
                    aria-label={"Mover " + (b.label || "região")}
                    onPointerDown={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelect?.(b.id, false, true);
                        suppressClick.current = true;
                      } else gesture(e, b, "move");
                    }}
                  >
                    <GripVertical size={15} aria-hidden="true" />
                  </button>
                )}
                {onResize && (
                  <button
                    type="button"
                    className="resize"
                    tabIndex={-1}
                    data-keep-editor={active ? true : undefined}
                    aria-label={"Redimensionar " + (b.label || "região")}
                    onPointerDown={(e) => gesture(e, b, "resize")}
                  >
                    <MoveHorizontal size={14} aria-hidden="true" />
                  </button>
                )}
                {b.kind === "text" &&
                  (active ? (
                    <TextEditor {...active} block={b} styles={styles} />
                  ) : (
                    <div
                      className={
                        b.style === "heading" ? "note-heading" : "note"
                      }
                      data-edit-field="text"
                    >
                      <NoteContent block={b} placed={placed} lookup={navigationStatus} onFollow={onFollowLink} styles={styles} />
                    </div>
                  ))}
                {b.kind === "image" && (
                  <>
                    {b.src.startsWith("sketch:") ? (
                      <div style={{ height: b.height }}>
                        <Sketch kind={b.src} />
                      </div>
                    ) : b.src ? (
                      <img
                        src={b.src}
                        alt={b.label || "Imagem incorporada"}
                        style={{ height: b.height }}
                      />
                    ) : (
                      <span className="placeholder">
                        Selecione uma imagem no inspetor.
                      </span>
                    )}
                    {label ||
                      (b.label && (
                        <small data-edit-field="label">{b.label}</small>
                      ))}
                  </>
                )}
                {b.kind === "equation" && (
                  <>
                    {label ||
                      (b.label && (
                        <div className="field-label" data-edit-field="label">
                          {b.label}
                        </div>
                      ))}
                    {active?.target.field === "source" ? (
                      <VisualEditor
                        {...active}
                        source={b.source}
                        sourceFormat={b.sourceFormat}
                        symbolDocument={symbolDocument}
                        results={results}
                        appearance={appearance}
                      />
                    ) : (
                      <EqView b={b} r={r} speech={speech} appearance={appearance} stale={outdated} />
                    )}
                  </>
                )}
                {b.kind === "plot" && (
                  <>
                    <div className="plot-title">
                      {label || (
                        <strong data-edit-field="label">
                          {b.label || "Gráfico XY"}
                        </strong>
                      )}
                      {!b.series && <span>{b.expression}</span>}
                    </div>
                    {r?.plot && (
                      <Chart
                        curve={r.plot}
                        series={r.plotSeries}
                        width={b.w - 14}
                        variable={b.series ? "X" : b.variable}
                      />
                    )}
                  </>
                )}
                {b.kind === "plot" && r?.plotSeries && <PlotLegend series={r.plotSeries} />}
                {b.kind === "table" && (
                  <>
                    <div className="table-heading">
                      {label || <strong data-edit-field="label">{b.label || "Tabela de dados"}</strong>}
                      {onEdit && (
                        <button type="button" className="outline" onClick={(e) => {
                          e.stopPropagation();
                          onEdit(b.id);
                        }}>{b.mode === "input" ? "Editar tabela" : "Ver resultados"}</button>
                      )}
                    </div>
                    <TablePreview
                      data={b.mode === "input" ? b : r?.table}
                      previewName={b.mode === "input" ? "Entrada" : "Resultado"}
                    />
                  </>
                )}
                {b.kind === "summary" && (
                  <div className="linked">
                    <div>
                      {label || (
                        <small data-edit-field="label">
                          {b.label || "Resultado vinculado"}
                        </small>
                      )}
                      <strong>
                        {ref?.display ??
                          (ref?.disabled ? "Equação de origem desativada" : ref?.error
                            ? "Resultado inválido"
                            : ref
                              ? "Sem resultado"
                              : b.missingTarget || b.target
                                ? "Origem ausente"
                                : "Escolha uma equação")}
                      </strong>
                    </div>
                    {ref?.display && onJump && (
                      <button
                        title="Ir à equação de origem"
                        aria-label="Ir à equação de origem"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJump?.(b.target);
                        }}
                      >
                        <ArrowUpRight size={17} />
                      </button>
                    )}
                  </div>
                )}
                {b.kind === "verification" && (
                  <VerificationView
                    block={b}
                    report={r?.verification}
                    title={label || <strong data-edit-field="label">{b.label || "Verificação"}</strong>}
                    onJump={onJump}
                  />
                )}
                {calculation && <small className="calculation-notice">{calculation}</small>}
                {r?.error && b.kind !== "verification" && (
                  <div className="formula-error">
                    <TriangleAlert size={13} />
                    {r.error}
                    {onErrorHelp && !active && (
                      <button type="button" aria-label="Ajuda sobre este erro" title="Ajuda sobre este erro (F1)"
                        onClick={(event) => { event.stopPropagation(); onErrorHelp(b.id, r.error!); }}>
                        <CircleHelp size={15} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
                {attachments && attachments.length > 0 && (
                  <div className="region-links" aria-label="Vínculos de navegação">
                    {attachments.map((link) => <LinkButton key={link.id} block={b} link={link}
                      status={navigationStatus!(b, link)} onFollow={onFollowLink!} />)}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Paper({
  doc,
  page,
  index,
  projection,
  modelAppendix,
  reportFileName,
  ...actions
}: Props) {
  const g = page.geometry;
  const height = page.contentHeight;
  const report = doc.print.report;
  const total = modelAppendix?.total ?? projection?.total ?? doc.print.breaks.length;
  const reportText = (lines: string[]) =>
    lines.map((line, i) => (
      <div className="report-line" key={i}>
        {line}
      </div>
    ));

  return (
    <article
      className={"sheet" + (actions.grid ? " grid" : "")}
      aria-label={"Folha " + (index + 1)}
      style={
        {
          "--sheet-scale": actions.scale ?? 1,
          width: g.width,
          height: g.height,
          backgroundColor: doc.styles?.background,
          "--paper-left": g.margins.left + "px",
          "--paper-right": g.margins.right + "px",
          "--paper-head": Math.max(0, g.margins.top - 18) + "px",
          "--paper-body-top": g.bodyTop + "px",
          "--paper-body-height": height + "px",
          "--paper-footer": Math.max(0, g.margins.bottom - 24) + "px",
        } as CSSProperties
      }
    >
      {report ? (
        <header className="sheet-head report-head">
          {report.logo && (!report.firstDifferent || index === 0) && (
            <img src={report.logo} alt="Identificação gráfica" />
          )}
          <h1 title={page.name}>{page.name}</h1>
          {reportText(identityHeader(report, g.bodyWidth, index === 0))}
        </header>
      ) : (
        <div className="sheet-head">
          <div className="folio-head">
            <span>
              <i /> MEMÓRIA DE CÁLCULO
            </span>
            <span>MATHSTRUCT</span>
          </div>
          <h1>{page.name}</h1>
        </div>
      )}
      {modelAppendix ? (
        <section className="page-body model-appendix" aria-label="Ficha do modelo">
          {reportText(modelAppendix.lines)}
        </section>
      ) : projection ? (
        <div
          className="page-body"
          style={{
            right: "auto",
            width: projection.tile.width * projection.scale,
            height: projection.tile.height * projection.scale,
            overflow: "hidden",
          }}
        >
          <RegionLayer
            className="print-content"
            projected
            scale={projection.scale}
            blocks={page.blocks}
            styles={doc.styles}
            results={actions.results}
            stale={actions.stale}
            origin={projection.tile}
          />
        </div>
      ) : (
        <RegionLayer
          {...actions}
          styles={doc.styles}
          className="page-body"
          origin={{ x: 0, y: page.startY }}
          layoutViewport={{
            left: 0,
            top: page.startY,
            right: g.bodyWidth,
            bottom: page.startY + height,
          }}
          blocks={page.blocks}
        />
      )}
      {report ? (
        <footer className="sheet-footer report-foot">
          {reportText(reportLines(report.footer || "", g.bodyWidth))}
          {report.fileName &&
            reportText(reportLines(reportFileName, g.bodyWidth))}
          <div className="report-folio">
            <span>{doc.title}</span>
            {report.numbering !== false && (
              <b>
                {index + 1}/{total}
              </b>
            )}
          </div>
        </footer>
      ) : (
        <footer className="sheet-footer">
          <span>
            <Sigma size={12} /> {doc.title}
          </span>
          <span>
            {String(index + 1).padStart(2, "0")} /{" "}
            {String(projection?.total ?? doc.print.breaks.length).padStart(
              2,
              "0",
            )}
          </span>
        </footer>
      )}
    </article>
  );
}
