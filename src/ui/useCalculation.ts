import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { calculationClosure, changedCalculations, isCalculated, planCalculation, type CalculationPlan } from "../core/calculationPlan";
import type { CalculationReply, CalculationRequest } from "../core/calculationWorker";
import type { Result } from "../core/engine";
import type { Worksheet } from "../core/model";

interface Revision {
  plan: CalculationPlan;
  identity: string;
  tokens: ReadonlyMap<string, symbol>;
}

function revisionFor(plan: CalculationPlan, identity: string, previous?: Revision): Revision {
  const sameDocument = previous?.identity === identity;
  const changed = sameDocument ? changedCalculations(previous.plan, plan) : new Set(plan.regions.keys());
  const tokens = sameDocument && !changed.size && previous.tokens.size === plan.regions.size
    ? previous.tokens
    : new Map([...plan.regions.keys()].map((id) => [id,
      changed.has(id) ? Symbol(id) : previous?.tokens.get(id) ?? Symbol(id),
    ]));
  return { plan, identity, tokens };
}

interface Reading {
  token: symbol;
  result?: Result;
}
interface Publication {
  identity: string;
  readings: ReadonlyMap<string, Reading>;
}
type Status = "idle" | "running" | "cancelled" | "failed";

export function useCalculation(doc: Worksheet, session: number) {
  const identity = `${session}:${doc.documentId}`;
  const mode = doc.calculationMode ?? "automatic";
  const document = useMemo(() => ({
    blocks: doc.blocks.filter(isCalculated), indexBase: doc.indexBase, customUnits: doc.customUnits,
  }), [doc.blocks, doc.indexBase, doc.customUnits]);
  const plan = useMemo(() => planCalculation(document), [document]);
  const [snapshot, setSnapshot] = useState(() => revisionFor(plan, identity));
  const revision = snapshot.plan === plan && snapshot.identity === identity
    ? snapshot : revisionFor(plan, identity, snapshot);
  if (snapshot !== revision) setSnapshot(revision);

  const [published, setPublished] = useState<Publication>({ identity, readings: new Map() });
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ identity: string; ids?: readonly string[] }>();
  const consumed = useRef(request);
  const worker = useRef<Worker | null>(null);
  const counter = useRef(0);
  const active = useRef<number | null>(null);
  const latest = useRef({ revision, mode, document });

  const { results, stale } = useMemo(() => {
    const current = new Map<string, Result>();
    const dirty = new Set<string>();
    for (const [id, token] of revision.tokens) {
      const entry = published.identity === identity ? published.readings.get(id) : undefined;
      if (entry?.result) current.set(id, entry.result);
      if (entry?.token !== token) dirty.add(id);
    }
    return { results: current, stale: dirty };
  }, [revision.tokens, published, identity]);

  function stop() {
    active.current = null;
    worker.current?.terminate();
    worker.current = null;
  }

  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = { revision, mode, document };
    if (previous.revision.tokens !== revision.tokens || previous.revision.identity !== identity || previous.mode !== mode) {
      if (active.current !== null) stop();
      setStatus("idle");
      setError("");
    }
  }, [revision, mode, document, identity]);
  useEffect(() => () => stop(), []);

  useEffect(() => {
    const requested = request !== consumed.current && request?.identity === identity;
    consumed.current = request;
    if (!requested && mode !== "automatic") return;
    const current = latest.current;
    const currentPlan = current.revision.plan;
    const included = requested && request.ids ? calculationClosure(currentPlan, request.ids) : undefined;
    const targets = included ?? new Set(currentPlan.regions.keys());
    if (active.current !== null) stop();
    if (!targets.size) return;

    const id = ++counter.current;
    const tokens = current.revision.tokens;
    const isCurrent = () => active.current === id && latest.current.revision.tokens === tokens &&
      latest.current.revision.identity === identity && latest.current.mode === mode;
    function fail(message: string) {
      if (!isCurrent()) return;
      stop();
      setError(message);
      setStatus("failed");
    }
    active.current = id;
    setStatus("running");
    setError("");
    try {
      const thread = worker.current ??= new Worker(new URL("../core/calculationWorker.ts", import.meta.url), { type: "module" });
      thread.onerror = () => fail("Não foi possível executar o cálculo em segundo plano.");
      thread.onmessageerror = () => fail("Não foi possível ler o resultado do cálculo.");
      thread.onmessage = ({ data }: MessageEvent<CalculationReply>) => {
        if (data.run !== id || !isCurrent()) return;
        if ("error" in data) {
          fail(data.error);
          return;
        }
        const returned = new Map(data.results);
        setPublished((previous) => {
          const readings = new Map<string, Reading>();
          for (const [region, token] of tokens) {
            if (targets.has(region)) readings.set(region, { token, result: returned.get(region) });
            else {
              const reading = previous.identity === identity && previous.readings.get(region);
              if (reading) readings.set(region, reading);
            }
          }
          return { identity, readings };
        });
        active.current = null;
        setStatus("idle");
      };
      thread.postMessage({ run: id, document: current.document, included } satisfies CalculationRequest);
    } catch {
      fail("Não foi possível iniciar o cálculo em segundo plano.");
    }
  }, [identity, mode, revision.tokens, request]);

  return {
    results, stale, status, error,
    recalculate: (ids?: readonly string[]) => setRequest({ identity, ids }),
    cancel: () => {
      if (active.current === null) return;
      stop();
      setStatus("cancelled");
    },
  };
}
