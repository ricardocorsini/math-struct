import { declarations, type CalculationDocument } from "./engine";
import { iterationIndices } from "./iteration";
import { DEFAULT_INDEX_BASE, ordered, plotSeries, type Block } from "./model";
import { builtins, canonicalNames, formulaSyntax, type Syntax } from "./syntax";
import { resolveUnits } from "./units";

export const isCalculated = (block: Block) =>
  block.kind !== "text" && block.kind !== "image";

interface PlannedRegion {
  key: string;
  antecedents: ReadonlySet<string>;
}

export interface CalculationPlan {
  settings: string;
  regions: ReadonlyMap<string, PlannedRegion>;
}

interface Definition {
  id: string;
  order: number;
  canFallBack: boolean;
}

function readSymbols(
  node: Syntax, locals: readonly string[], read: (name: string) => void, column: (id: string) => void,
) {
  const walk = (child: Syntax) => readSymbols(child, locals, read, column);
  const name = "symbol" in node ? node.symbol : "variable" in node ? node.variable :
    "constant" in node ? node.constant : "call" in node && !builtins.has(node.call) ? node.call : undefined;
  if (name && !locals.includes(name)) read(name);
  if ("tableColumn" in node) column(node.tableColumn);
  else if ("cases" in node) {
    for (const branch of node.cases) {
      walk(branch.condition);
      walk(branch.value);
    }
    walk(node.otherwise);
  } else if ("vector" in node) node.vector.forEach(walk);
  else if ("matrix" in node) node.matrix.forEach((row) => row.forEach(walk));
  else if ("collection" in node) {
    walk(node.collection);
    walk(node.index);
    if (node.column) walk(node.column);
  } else if ("iteration" in node) {
    const count = iterationIndices(node.iteration, node.args.length) ?? 0;
    if (!count) node.args.forEach(walk);
    else {
      const indices = node.args.slice(0, count).flatMap((arg) => "symbol" in arg ? [arg.symbol] : []);
      node.args.slice(count, -1).forEach(walk);
      readSymbols(node.args.at(-1)!, [...locals, ...indices], read, column);
    }
  } else if ("args" in node) node.args.forEach(walk);
}

export function planCalculation({ blocks, indexBase = DEFAULT_INDEX_BASE, customUnits }: CalculationDocument): CalculationPlan {
  const regions = ordered(blocks.filter(isCalculated));
  const byId = new Map(regions.map((block, order) => [block.id, { block, order }]));
  const globals = new Map<string, Definition>();
  const ordinary = new Map<string, Definition[]>();
  const columns = new Map<string, string>();
  const headers = declarations(regions);
  const unitNames = resolveUnits(customUnits).names;
  regions.forEach((block, order) => {
    if (block.kind === "table" && block.mode === "input") {
      for (const column of block.columns) columns.set(column.id, block.id);
    }
    if (block.kind !== "equation") return;
    const declaration = headers.get(block.id)?.header;
    if (!declaration) return;
    const definition = { id: block.id, order, canFallBack: !!declaration.targets && !block.disabled };
    if (declaration.global) {
      if (!globals.has(declaration.name)) globals.set(declaration.name, definition);
    } else for (const name of declaration.targets ?? (declaration.name ? [declaration.name] : [])) {
      const existing = ordinary.get(name);
      if (existing) existing.push(definition);
      else ordinary.set(name, [definition]);
    }
  });

  const planned = new Map<string, PlannedRegion>();
  regions.forEach((block, order) => {
    const antecedents = new Set<string>();
    const pending = new Set<string>();
    const declaration = headers.get(block.id)?.header;
    const read = (name: string) => {
      const global = globals.get(name);
      if (declaration?.global) {
        if (global) {
          if (global.order >= order) pending.add(global.id);
          if (global.id !== block.id) antecedents.add(global.id);
        }
        return;
      }
      const definitions = ordinary.get(name) ?? [];
      for (let i = definitions.length - 1; i >= 0; i--) {
        const candidate = definitions[i];
        if (candidate.order >= order) continue;
        antecedents.add(candidate.id);
        // A failed simultaneous assignment leaves the previous binding in place.
        if (!candidate.canFallBack) return;
      }
      if (global) antecedents.add(global.id);
      else {
        const next = definitions.find((candidate) => candidate.order >= order);
        if (next) pending.add(next.id);
      }
    };
    const column = (id: string) => {
      const table = columns.get(id);
      if (table) antecedents.add(table);
    };
    const formula = (source: string, local: string[] = []) => {
      const syntax = formulaSyntax(source, unitNames);
      if (syntax) readSymbols(syntax.expression, [...local, ...(syntax.parameters ?? [])], read, column);
    };
    const linked = (id: string, earlier = false) => {
      const origin = byId.get(id);
      if (origin?.block.kind !== "equation") return;
      if (earlier && origin.order >= order) pending.add(id);
      else antecedents.add(id);
    };

    let input: unknown;
    switch (block.kind) {
      case "equation": {
        const primary = declaration?.global ? globals.get(declaration.name) : undefined;
        if (primary && primary.id !== block.id) antecedents.add(primary.id);
        else if (!block.disabled && !block.sourceFormat) formula(block.source);
        input = [block.source, block.sourceFormat, block.disabled ?? false, block.unit,
          block.precision, block.substitution, block.product, block.label, block.scratch ?? false];
        break;
      }
      case "plot": {
        const series = plotSeries(block);
        for (const item of series) {
          if (!item.visible) continue;
          if (item.source === "columns") {
            column(item.xColumn);
            column(item.yColumn);
          } else if (item.source === "vectors") {
            formula(item.x);
            formula(item.y);
          } else {
            formula(item.start);
            formula(item.end);
            formula(item.expression, [canonicalNames(item.variable)]);
          }
        }
        input = [!!block.series, series, block.xUnit, block.yUnit];
        break;
      }
      case "table":
        if (block.mode === "result") linked(block.target);
        input = [block.mode, block.target, block.columns, block.rows, block.label, block.scratch ?? false];
        break;
      case "summary":
        linked(block.target);
        input = block.target;
        break;
      case "verification":
        for (const operand of [block.left, block.right]) {
          if (operand.mode === "result") linked(operand.target, true);
          else formula(operand.expression);
        }
        input = [block.left, block.right, block.operator];
        break;
    }
    planned.set(block.id, {
      key: JSON.stringify([block.kind, input, [...antecedents], [...pending]]),
      antecedents,
    });
  });
  return { settings: JSON.stringify([indexBase, customUnits ?? []]), regions: planned };
}

export function calculationClosure(plan: CalculationPlan, ids: readonly string[]) {
  const included = new Set<string>();
  const pending = [...ids];
  while (pending.length) {
    const id = pending.pop()!;
    const region = plan.regions.get(id);
    if (!region || included.has(id)) continue;
    included.add(id);
    for (const ancestor of region.antecedents) pending.push(ancestor);
  }
  return included;
}

export function changedCalculations(before: CalculationPlan, after: CalculationPlan) {
  const changed = new Set<string>();
  const reverse = new Map<string, string[]>();
  for (const [id, region] of after.regions) {
    if (before.settings !== after.settings || before.regions.get(id)?.key !== region.key)
      changed.add(id);
    for (const ancestor of region.antecedents) {
      const dependents = reverse.get(ancestor);
      if (dependents) dependents.push(id);
      else reverse.set(ancestor, [id]);
    }
  }
  for (const id of changed)
    for (const dependent of reverse.get(id) ?? []) changed.add(dependent);
  return changed;
}
