import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Block, Worksheet } from "../core/model";
import type { Result } from "../core/engine";
import { modelPrintPages } from "../core/modelInfo";
import { paperGeometry } from "../core/paper";
import {
  planPrint,
  printNumbers,
  type PrintBox,
  type PrintRect,
} from "../core/printPlan";
import { PrintMath } from "./MathView";
import { baseMath, contrastRatio, paragraphsOf, resolveMathAppearance, resolveParagraph } from "../core/textFormat";
import { Paper, RegionLayer } from "./Paper";
import { PrintDiagnostics } from "./PrintDiagnostics";
import { measureRegions, type Position } from "./layout";

// Follow the definitions actually used, including linked results and intermediate equations.
function scratchOrigins(
  block: Block,
  byId: Map<string, Block>,
  results: Map<string, Result>,
) {
  const visited = new Set<string>();
  const origins: Block[] = [];
  const pending =
    block.kind === "summary"
      ? [block.target]
      : [...(results.get(block.id)?.definitionIds ?? [])];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const origin = byId.get(id);
    if (origin?.scratch) origins.push(origin);
    for (const dep of results.get(id)?.definitionIds ?? []) pending.push(dep);
  }
  return origins;
}

export function PrintOutput({
  reportFileName,
  doc,
  results,
  stale,
  printing,
  open,
  onClose,
  onInspect,
  onApply,
}: {
  doc: Worksheet;
  results: Map<string, Result>;
  stale: ReadonlySet<string>;
  reportFileName: string;
  printing: boolean;
  open: boolean;
  onClose: () => void;
  onInspect: (id: string) => void;
  onApply: (position: Position) => void;
}) {
  const g = useMemo(
    () => paperGeometry(doc.print, reportFileName),
    [doc.print, reportFileName],
  );
  const [custom, setCustom] = useState(false),
    [fit, setFit] = useState(false),
    [range, setRange] = useState(""),
    [current, setCurrent] = useState(1);
  const [area, setArea] = useState<PrintRect>({
    x: 0,
    y: 0,
    width: g.bodyWidth,
    height: g.bodyHeight,
  });
  const appendices = useMemo(
    () => (open || printing) && !custom && doc.modelInfo ? modelPrintPages(doc.modelInfo, g) : [],
    [open, printing, custom, doc.modelInfo, g],
  );
  const originX = custom && Number.isFinite(area.x) ? area.x : 0;
  const layout = useMemo(
    () => ({
      ...doc,
      blocks: doc.blocks.map((b) => {
        if (fit || b.kind !== "equation" || b.x < originX) return b;
        const remaining = g.bodyWidth - ((b.x - originX) % g.bodyWidth);
        return b.w > remaining ? { ...b, w: remaining } : b;
      }),
    }),
    [doc, fit, g.bodyWidth, originX],
  );
  const report = useMemo(
    () => ({ ...layout, blocks: layout.blocks.filter((b) => !b.scratch) }),
    [layout],
  );
  const equations = useMemo(
    () =>
      new Set(
        report.blocks.filter((b) => b.kind === "equation").map((b) => b.id),
      ),
    [report],
  );
  const byId = useMemo(
    () => new Map(doc.blocks.map((b) => [b.id, b])),
    [doc.blocks],
  );
  const scratchCount = doc.blocks.length - report.blocks.length;
  const dialog = useRef<HTMLDialogElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [cache, setCache] = useState<{
    document: Worksheet;
    layout: Worksheet;
    results: Map<string, Result>;
    stale: ReadonlySet<string>;
    boxes: PrintBox[];
  } | null>(null);
  const measured = cache?.document === doc ? cache.boxes : null;
  const needsMeasure = (open || printing) && (cache?.layout !== layout || cache.results !== results || cache.stale !== stale);
  useLayoutEffect(() => {
    if (measure.current && needsMeasure) {
      setCache({
        document: doc,
        layout,
        results,
        stale,
        boxes: measureRegions(measure.current, layout),
      });
    }
  }, [doc, layout, needsMeasure, results, stale]);
  useEffect(() => {
    if (open && measured && !dialog.current?.open) dialog.current?.showModal();
  }, [open, measured]);
  const plan = useMemo(() => {
    if ((!open && !printing) || !measured) return null;
    return planPrint(
      measured.filter((b) => !byId.get(b.id)?.scratch),
      doc.print.breaks,
      g,
      custom ? area : null,
      fit,
      equations,
    );
  }, [open, printing, measured, byId, doc, g, custom, area, fit, equations]);
  const measurement = needsMeasure && (
    <div ref={measure} className="print-measure" aria-hidden="true" inert>
      <RegionLayer
        className="measurement-regions"
        origin={{ x: 0, y: 0 }}
        blocks={layout.blocks}
        styles={doc.styles}
        results={results}
        stale={stale}
      />
    </div>
  );
  if (!plan)
    return <PrintMath.Provider value={true}>{measurement}</PrintMath.Provider>;
  const { tiles, scale } = plan,
    total = tiles.length + appendices.length,
    error = total > 256
      ? "O plano com a ficha do modelo ultrapassa 256 páginas."
      : plan.empty && appendices.length ? "" : plan.error,
    active = Math.min(current, total);
  const chosen = printNumbers(range, total);
  const worksheetPages = chosen.filter((page) => page <= tiles.length);
  const activeTile = tiles[active - 1];
  const emitted = new Set(worksheetPages.flatMap((n) => tiles[n - 1].ids));
  const lowContrast = open && report.blocks.filter((block) => {
    if (!emitted.has(block.id) || (!doc.styles && !block.decoration)) return false;
    const color = block.decoration?.background ?? doc.styles?.background ?? "#ffffff";
    if (block.kind === "equation")
      return contrastRatio(resolveMathAppearance(block, doc.styles)?.color ?? baseMath.color, color) < 4.5;
    if (block.kind !== "text") return false;
    const format = new Map(block.formatting?.paragraphs?.map((p) => [p.index, p]));
    return paragraphsOf(block.text).some((p) => p.text.trim() &&
      contrastRatio(resolveParagraph(block.style, format.get(p.index), doc.styles).color, color) < 4.5);
  }) || [];
  const warnings =
    measured?.filter((b) => {
      if (
        !equations.has(b.id) ||
        !tiles.some((tile) => tile.ids.includes(b.id))
      )
        return false;
      const w = g.bodyWidth / scale;
      const remaining = w - ((b.x - originX) % w);
      return b.height > g.bodyHeight / scale || b.width > remaining + 1;
    }) ?? [];
  function sheet(n: number) {
    const tile = tiles[n - 1];
    if (!tile) {
      const lines = appendices[n - tiles.length - 1];
      return (
        <Paper
          key={n}
          doc={doc}
          index={n - 1}
          reportFileName={reportFileName}
          results={results}
          modelAppendix={{ lines, total }}
          page={{
            id: String(n), name: "Ficha do modelo", startY: 0,
            endY: g.bodyHeight, geometry: g, contentHeight: g.bodyHeight, blocks: [],
          }}
        />
      );
    }
    const ids = new Set(tile.ids);
    return (
      <Paper
        reportFileName={reportFileName}
        key={n}
        doc={doc}
        index={n - 1}
        results={results}
        stale={stale}
        projection={{ tile, scale, total }}
        page={{
          id: String(n),
          name: tile.name,
          startY: tile.y,
          endY: tile.y + tile.height,
          geometry: g,
          contentHeight: g.bodyHeight,
          blocks: report.blocks.filter((b) => ids.has(b.id)),
        }}
      />
    );
  }
  const zoom = Math.min(330 / g.width, 350 / g.height);
  return (
    <PrintMath.Provider value={true}>
      {measurement}
      {open && (
        <dialog
          ref={dialog}
          className="export-dialog"
          aria-label="Prévia de impressão"
          onCancel={(event) => {
            event.preventDefault();
            onClose();
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <header>
            <h2>Prévia de impressão</h2>
            <button onClick={onClose} aria-label="Fechar prévia">
              ×
            </button>
          </header>
          <div className="export-options">
            <label>
              Conteúdo
              <select
                value={custom ? "area" : "all"}
                onChange={(e) => {
                  setCustom(e.target.value === "area");
                  setRange("");
                  setCurrent(1);
                }}
              >
                <option value="all">Todo o conteúdo</option>
                <option value="area">Área delimitada</option>
              </select>
            </label>
            <label>
              Escala
              <select
                value={fit ? "fit" : "actual"}
                onChange={(e) => {
                  setFit(e.target.value === "fit");
                  setRange("");
                  setCurrent(1);
                }}
              >
                <option value="actual">Manter 100%</option>
                <option value="fit">Ajustar à largura</option>
              </select>
            </label>
            {custom &&
              (
                Object.entries({
                  x: "X",
                  y: "Y",
                  width: "Largura",
                  height: "Altura",
                }) as [keyof PrintRect, string][]
              ).map(([key, label]) => (
                <label key={key}>
                  {label} (px)
                  <input
                    type="number"
                    min={key === "x" || key === "y" ? 0 : 1}
                    value={Number.isNaN(area[key]) ? "" : area[key]}
                    onChange={(e) => {
                      setArea({ ...area, [key]: e.target.valueAsNumber });
                      setCurrent(1);
                      setRange("");
                    }}
                  />
                </label>
              ))}
            <label>
              Páginas para emitir
              <input
                value={range}
                placeholder="Todas (ex.: 2-3, 5)"
                onChange={(e) => setRange(e.target.value)}
              />
            </label>
          </div>
          {warnings.length > 0 && (
            <p role="status">
              Equação que excede o espaço útil:{" "}
              {warnings.map((b) => byId.get(b.id)?.label || b.id).join(", ")}.
              Escolha “Ajustar à largura” em Escala ou altere o formato e a
              orientação em Papel e quebras.
            </p>
          )}
          {scratchCount > 0 && (
            <p>Regiões omitidas como rascunho: {scratchCount}</p>
          )}
          {lowContrast.length > 0 && <p className="hint">
            Contraste abaixo de 4,5:1 em {lowContrast.length} {lowContrast.length === 1 ? "região" : "regiões"} de texto ou equação.
            Confira as cores na prévia.
          </p>}
          {measured && ((!error && worksheetPages.length > 0) || plan.empty) && (
            <PrintDiagnostics
              key={JSON.stringify([custom, area, fit, range])}
              doc={doc}
              boxes={measured}
              area={custom ? area : null}
              tiles={tiles}
              pages={worksheetPages}
              results={results}
              onInspect={onInspect}
              onApply={onApply}
            />
          )}
          {error ? (
            <p role="status">{error}</p>
          ) : (
            <>
              <p>
                {doc.print.paper} · {Number((scale * 100).toPrecision(3))}% ·{" "}
                {total} {total === 1 ? "página" : "páginas"}. Ordem da esquerda
                para a direita, depois de cima para baixo.
              </p>
              <p>
                Regiões fora da área: {plan.excluded} · Regiões cortadas pelos
                limites: {plan.divided}
              </p>
              <div
                className="export-pages"
                aria-label="Páginas da prévia"
                style={{
                  gridTemplateColumns: `repeat(${tiles.at(-1)?.column ?? 1}, max-content)`,
                }}
              >
                {tiles.map((t, i) => (
                  <button
                    key={i}
                    aria-pressed={active === i + 1}
                    onClick={() => setCurrent(i + 1)}
                  >
                    {i + 1} · L{t.row} C{t.column}
                  </button>
                ))}
                {appendices.map((_, i) => {
                  const n = tiles.length + i + 1;
                  return (
                    <button key={n} aria-pressed={active === n} onClick={() => setCurrent(n)}>
                      {n} · Ficha do modelo
                    </button>
                  );
                })}
              </div>
              <p>
                Página {active}
                {activeTile ? (
                  <> · X {Math.round(activeTile.x)} a{" "}
                    {Math.round(activeTile.x + activeTile.width)} px ·
                    Y {Math.round(activeTile.y)} a{" "}
                    {Math.round(activeTile.y + activeTile.height)} px</>
                ) : " · Ficha do modelo"}
              </p>
              {scratchCount > 0 &&
                activeTile?.ids.map((id) => {
                  const block = byId.get(id)!;
                  const origins = scratchOrigins(block, byId, results);
                  return (
                    origins.length > 0 && (
                      <details key={id}>
                        <summary>
                          Origens de rascunho ·{" "}
                          {block.label ||
                            results.get(id)?.name ||
                            (block.kind === "equation"
                              ? block.source
                              : "Resultado")}
                        </summary>
                        {origins.map((b) => (
                          <button key={b.id} onClick={() => onInspect(b.id)}>
                            {b.label ||
                              (b.kind === "equation" ? b.source : b.id)}
                          </button>
                        ))}
                      </details>
                    )
                  );
                })}
              <div
                className="export-preview"
                style={{ width: g.width * zoom, height: g.height * zoom }}
              >
                <div
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "top left",
                  }}
                >
                  {sheet(active)}
                </div>
              </div>
            </>
          )}
          <footer>
            <span role="status">
              {!error &&
                (chosen.length
                  ? chosen.length +
                    (chosen.length === 1
                      ? " página para emitir"
                      : " páginas para emitir")
                  : "Informe páginas entre 1 e " + total + ".")}
            </span>
            <button
              disabled={!!error || !chosen.length}
              onClick={() => window.print()}
            >
              Imprimir ou salvar PDF
            </button>
          </footer>
        </dialog>
      )}
      {printing && (
        <div
          className="print-pages"
          aria-hidden="true"
          style={{ "--print-paper-height": g.height + "px" } as CSSProperties}
        >
          <style>{`@page {size:${g.width}px ${g.height}px;margin:0;}`}</style>
          {error ||
            (!chosen.length
              ? "Nenhuma página selecionada."
              : chosen.map(sheet))}
        </div>
      )}
    </PrintMath.Provider>
  );
}
