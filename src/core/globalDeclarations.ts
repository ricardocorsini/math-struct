import { iterationIndices } from "./iteration";
import type { DiagnosticStep } from "./engine";
import type { Equation } from "./model";
import { formulaSyntax, ROOT_FUNCTION, type statement, type Syntax } from "./syntax";

export interface Declaration {
  block: Equation;
  header: ReturnType<typeof statement>;
}

function dependencies(
  node: Syntax,
  targets: ReadonlyMap<string, Declaration>,
  params: readonly string[],
  found: Set<string>,
) {
  function add(name: string, call: boolean, arity?: number) {
    if (params.includes(name)) return false;
    const header = targets.get(name)?.header;
    if (!header || Boolean(header.params) !== call ||
        (arity !== undefined && header.params?.length !== arity))
      return false;
    found.add(name);
    return true;
  }
  const read = (child: Syntax) => dependencies(child, targets, params, found);
  if ("cases" in node) {
    // Only classify dependencies that must be read. An inactive branch is harmless.
    for (const { condition, value } of node.cases) {
      read(condition);
      if (!("n" in condition)) return;
      if (condition.n !== 0) {
        read(value);
        return;
      }
    }
    read(node.otherwise);
    return;
  }
  if ("op" in node && (node.op === "and" || node.op === "or")) {
    const [left, right] = node.args;
    read(left);
    if ("n" in left && (node.op === "and" ? left.n !== 0 : left.n === 0)) read(right);
    return;
  }
  if ("vector" in node) {
    node.vector.forEach(read);
    return;
  }
  if ("matrix" in node) {
    node.matrix.forEach((row) => row.forEach(read));
    return;
  }
  if ("collection" in node) {
    read(node.collection);
    read(node.index);
    if (node.column) read(node.column);
    return;
  }
  if ("iteration" in node) {
    const count = iterationIndices(node.iteration, node.args.length)!;
    if (count) {
      const indices = node.args.slice(0, count).flatMap(arg => "symbol" in arg ? [arg.symbol] : []);
      node.args.slice(count, -1).forEach(read);
      dependencies(node.args.at(-1)!, targets, [...params, ...indices], found);
    } else node.args.forEach(read);
    return;
  }
  if ("call" in node && node.call === ROOT_FUNCTION) {
    // The first argument is a name, not an evaluated scalar.
    if (node.args.length === 5 && "symbol" in node.args[0] &&
        add(node.args[0].symbol, true, 1))
      node.args.slice(1).forEach(read);
    return;
  }
  const call = "call" in node;
  const name = call
    ? node.call
    : "symbol" in node
      ? node.symbol
      : "variable" in node
        ? node.variable
        : undefined;
  if (name) add(name, call, call ? node.args.length : undefined);
  if ("args" in node) node.args.forEach(read);
}

function cycleFrom(
  start: string,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const queue = [start];
  const parent = new Map([[start, start]]);
  for (const name of queue) {
    for (const next of edges.get(name) ?? []) {
      if (next === start) {
        const path = [name];
        while (path[path.length - 1] !== start)
          path.push(parent.get(path[path.length - 1])!);
        return path.reverse();
      }
      if (parent.has(next)) continue;
      parent.set(next, name);
      queue.push(next);
    }
  }
}

export function circularDefinitions(
  globals: ReadonlyMap<string, Declaration>,
  unitNames?: ReadonlySet<string>,
) {
  const edges = new Map<string, Set<string>>();
  for (const [name, { block, header }] of globals) {
    if (block.disabled || block.sourceFormat === "latex") continue;
    const syntax = formulaSyntax(block.source, unitNames);
    if (!syntax) continue;
    const found = new Set<string>();
    dependencies(syntax.expression, globals, header.params ?? [], found);
    if (found.size) edges.set(name, found);
  }
  const diagnoses = new Map<string, DiagnosticStep>();
  for (const name of edges.keys()) {
    const cycle = cycleFrom(name, edges);
    if (!cycle) continue;
    let cause: DiagnosticStep | undefined;
    for (const part of cycle.slice(1).reverse())
      cause = {
        regionId: globals.get(part)!.block.id,
        message: `Definição global de ${part} no ciclo.`,
        cause,
      };
    diagnoses.set(name, {
      regionId: globals.get(name)!.block.id,
      message: `Dependência circular entre globais: ${[...cycle, name].join(" → ")}.`,
      cause,
    });
  }
  return diagnoses;
}
