import { definitionHeader, type Result } from "./engine";
import { ordered, type Worksheet } from "./model";
import { dimensionText, type UnitRegistry } from "./units";
import { functionSignature, nativeFunctions } from "./nativeFunctions";
import { canonicalNames, constants, prettyName, unitsByName } from "./syntax";

export type SuggestionKind =
  | "parameter"
  | "variable"
  | "function"
  | "constant"
  | "unit"
  | "builtin";
export interface Suggestion {
  name: string;
  kind: SuggestionKind;
  detail: string;
  parameters?: readonly string[];
  definitionId?: string;
}

const catalog: Suggestion[] = [
  ...Array.from(
    constants,
    ([name, value]): Suggestion => ({
      name,
      kind: "constant",
      detail: String(value),
    }),
  ),
  ...Array.from(
    nativeFunctions,
    ([name, help]): Suggestion => ({
      name,
      kind: "builtin",
      detail: `${help.description} · ${functionSignature(name, help)}`,
      parameters: help.parameters,
    }),
  ),
  ...Array.from(
    unitsByName,
    ([name, dimension]): Suggestion => ({
      name,
      kind: "unit",
      detail: dimension,
    }),
  ),
];

export function definitionsAt(
  doc: Worksheet,
  regionId: string,
  results: ReadonlyMap<string, Result>,
) {
  const visible = new Map<string, Suggestion>();
  const prior = new Map<string, Suggestion>();
  const inactive = new Set<string>();
  const invalid = (result?: Result) => !!result?.error && !result.hasValue && result.value === undefined;
  const current = doc.blocks.find((block) => block.id === regionId);
  let currentGlobal = false;
  try {
    currentGlobal =
      current?.kind === "equation" && definitionHeader(current).global;
  } catch {
    /* Editing a partial header. */
  }
  let before = true;
  for (const block of ordered(doc.blocks)) {
    if (block.id === regionId) {
      before = false;
      continue;
    }
    if (block.kind !== "equation") continue;
    let declaration;
    try {
      declaration = definitionHeader(block);
    } catch {
      continue;
    }
    const { name, params, global, targets } = declaration;
    if (
      (!name && !targets) ||
      (!global && (!before || currentGlobal)) ||
      (global && currentGlobal && !before)
    )
      continue;
    const result = results.get(block.id);
    const into = global ? visible : prior;
    if (block.disabled) inactive.add(block.id);
    for (const symbol of targets ?? [name]) {
      if (global && into.has(symbol)) continue;
      if (!result || block.disabled || invalid(result)) {
        if (!targets || block.disabled)
          into.set(symbol, {
            name: symbol,
            kind: "variable",
            definitionId: block.id,
            detail: "",
          });
        continue;
      }
      const value = params
        ? `${symbol}(${params.join("; ")})`
        : targets
          ? undefined
          : result.display;
      into.set(symbol, {
        name: symbol,
        kind: params ? "function" : "variable",
        detail: [block.label, value].filter(Boolean).join(" · "),
        parameters: params ?? undefined,
        definitionId: block.id,
      });
    }
  }
  for (const [name, value] of prior) visible.set(name, value);
  for (const [name, value] of visible)
    if (inactive.has(value.definitionId!) || invalid(results.get(value.definitionId!)))
      visible.delete(name);
  return visible;
}

export function suggestSymbols(
  definitions: ReadonlyMap<string, Suggestion>,
  local: readonly string[],
  query: string,
  registry?: UnitRegistry,
) {
  const scoped = new Map(definitions);
  for (const name of local)
    scoped.set(name, {
      name,
      kind: "parameter",
      detail: "Argumento da função em edição",
    });
  const marker = query[0];
  const prefix = canonicalNames(
    marker === "@" || marker === "$" ? query.slice(1) : query,
  );
  const custom = Array.from(
    registry?.units.values() ?? [],
    ({ symbol, definition, quantity }): Suggestion => ({
      name: symbol,
      kind: "unit",
      detail: `${definition.factor} ${definition.reference} · ${dimensionText(quantity)}`,
    }),
  );
  const candidates = [...scoped.values(), ...catalog, ...custom].filter(
    ({ name, kind }) => {
      if (marker === "@" && kind !== "unit") return false;
      if (marker === "$" && kind !== "variable" && kind !== "parameter")
        return false;
      return name.startsWith(prefix) || prettyName(name).startsWith(prefix);
    },
  );
  const exact = candidates.some((item) => item.name === prefix);
  // Prefer exact names, then shorter completions. Keep case significant.
  return {
    exact,
    items: candidates.sort(
      (a, b) =>
        Number(b.name === prefix) - Number(a.name === prefix) ||
        a.name.length - b.name.length ||
        a.name.localeCompare(b.name, "pt-BR"),
    ),
  };
}
