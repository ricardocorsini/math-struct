import type { Result } from "../core/engine";
import type { Block } from "../core/model";

export function calculationNotice(block: Block, stale: boolean, result?: Result) {
  if (block.kind === "equation" && block.disabled) return "Equação desativada";
  if (stale) return result && !result.disabled ? "Cálculo desatualizado" : "Cálculo pendente";
  return undefined;
}
