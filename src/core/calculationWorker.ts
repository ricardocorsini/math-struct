import { calculate, type CalculationDocument, type Result } from "./engine";

export interface CalculationRequest {
  run: number;
  document: CalculationDocument;
  included?: Set<string>;
}

export type CalculationReply = { run: number } & (
  { results: [string, Result][] } | { error: string }
);

self.onmessage = (event: MessageEvent<CalculationRequest>) => {
  const { run, document, included } = event.data;
  try {
    // Only presentation data crosses the worker boundary. Units and other
    // mathematical values keep their original types inside the engine.
    const results = [...calculate(document, included)].map(([id, { value, ...result }]): [string, Result] => [id, result]);
    self.postMessage({ run, results } satisfies CalculationReply);
  } catch (error) {
    self.postMessage({ run, error: error instanceof Error ? error.message : String(error) } satisfies CalculationReply);
  }
};
