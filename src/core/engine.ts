import math, {
  type MathNode,
  type Scalar,
  type Unit,
} from "mathjs/lib/browser/math.js";
import {
  combineTemperatures,
  measureTemperature,
  temperatureAt,
  thermalFactor,
  thermalNotation,
  thermalSymbol,
  thermalUnit,
  thermalValue,
  type Temperature,
} from "./temperature";
import type { Block, DataTable, Equation, IndexBase, Plot, PlotSeries, Verification, Worksheet } from "./model";
import { DEFAULT_INDEX_BASE, ordered, plotSeries } from "./model";
import { speakFormula, speakUnit } from "./mathSpeech";
import { verificationSymbols, type VerificationReport, type VerificationSide } from "./verification";
import { adaptiveSamples } from "./plotSampling";
import { rangeLength, type IterationName } from "./iteration";
import {
  cellAddress, cellIssue, tableNumber, TABLE_FUNCTION, type TableData,
} from "./table";
import { fromLatex } from "./latex";
import { dimensionText, resolveUnits, standardUnit, unitScale, type UnitRegistry } from "./units";
import { bisect, type RootReport } from "./root";
import { circularDefinitions, type Declaration } from "./globalDeclarations";
import {
  matrix, matrixLine, matrixProduct, transpose, MAX_MATRIX_SIDE, type Matrix,
} from "./matrix";
import { linearResidual, solveLinearSystem, type LinearSystemReport } from "./linearSystem";

import {
  builtins,
  canonicalNames,
  comparisons,
  reservedName,
  constants,
  formulaChildren,
  greekNames,
  identifier,
  isUnitName,
  normal,
  operatorRank,
  ROOT_FUNCTION,
  LINEAR_FUNCTION,
  INTERPOLATION_FUNCTION,
  MATRIX_FUNCTIONS,
  matrixNodes,
  iterationParts,
  unitSpelling,
  statement,
  tableColumnId,
  tree,
} from "./syntax";
export { isUnitName, normal, prettyName, statement, tree } from "./syntax";

type Quantity = Scalar | Temperature;
export type MatrixValue = Matrix<Quantity>;
type Value = Quantity | VectorValue | MatrixValue;
const isTemperature = (value: Value): value is Temperature =>
  typeof value === "object" && value !== null && "kelvin" in value;
const kelvinUnit = math.unit(1, "K");

export function mathName(name: string): string {
  const [first, ...rest] = name.split("_");
  const base = greekNames.has(first)
    ? "\\" + first
    : first.length > 1
      ? `\\mathit{${first}}`
      : first;
  if (rest.length === 1 && !rest[0]) return base + "\\_";
  return rest.length ? `${base}_{\\mathrm{${rest.join("\\_")}}}` : base;
}
function unitQuantity(name: string, units?: UnitRegistry): Quantity {
  const temp = thermalUnit(name);
  if (temp) return temperatureAt(1, temp);
  try { return finite(units?.lookup(name) ?? standardUnit(name)); }
  catch (error) { throw new InvalidBinding(error instanceof Error ? error.message : String(error)); }
}
export type SymbolRole =
  | "variable"
  | "parameter"
  | "unit"
  | "constant"
  | "function"
  | "builtin"
  | "unresolved";
export interface SymbolUse {
  name: string;
  role: SymbolRole;
  definitionId?: string;
  explicit?: boolean;
  scope?: "global";
}
export interface Binding {
  id: string;
  scope?: "global";
  pending?: boolean;
  disabled?: boolean;
  value?: Value;
  fn?: { id: string; params: string[]; node: MathNode; scope: Scope };
  error?: string;
  diagnostic?: DiagnosticStep;
}
export type Scope = Map<string, Binding> & { units?: UnitRegistry };
function copyScope(source?: Scope, units = source?.units): Scope {
  return Object.assign(new Map(source), { units });
}
interface DefinitionReferences {
  symbols: SymbolUse[];
  dependencies: Map<string, string>;
  // Includes all origins when a call reads two definitions of the same symbol.
  definitionIds: Set<string>;
}
// Each link is an actual use or call. Failed bindings share their existing tail.
export interface DiagnosticStep {
  regionId: string;
  message: string;
  formula?: string;
  detail?: string;
  cause?: DiagnosticStep;
}
interface EvaluationSite {
  regionId: string;
  root: MathNode;
  globalOrigin?: { id: string; name: string };
  branches?: BranchChoice[];
  roots?: RootReport[];
  systems?: LinearSystemReport[];
}
export interface BranchChoice {
  regionId: string;
  branch: number | null;
}
export const branchLabel = ({ branch }: BranchChoice) =>
  branch === null ? "Senão" : "Trecho " + branch;
class TracedError extends Error {
  constructor(
    readonly step: DiagnosticStep,
    readonly unresolved?: UnresolvedName,
  ) {
    super(step.message);
  }
}
class InvalidBinding extends Error {
  constructor(
    message: string,
    readonly causeStep?: DiagnosticStep,
  ) {
    super(message);
  }
}
function atNode<T>(
  site: EvaluationSite,
  node: MathNode,
  evaluate: () => T,
  highlight: "operator" | "expression" = "operator",
): T {
  try {
    return evaluate();
  } catch (error) {
    if (error instanceof TracedError && error.step.regionId === site.regionId)
      throw error;
    let cause: DiagnosticStep | undefined;
    if (error instanceof TracedError) cause = error.step;
    else if (error instanceof InvalidBinding) cause = error.causeStep;
    else if (
      error instanceof UnresolvedName &&
      error.global &&
      error.definitionId &&
      error.definitionId !== site.regionId
    ) {
      cause = {
        regionId: error.definitionId,
        message: error.definitionId === site.globalOrigin?.id
          ? "Definição global de " + error.symbol + " ainda em avaliação."
          : "Definição global de " + error.symbol + " em posição posterior.",
      };
    }
    const origin = site.globalOrigin;
    // A runtime branch can close a cycle without invalidating other calls to its function.
    let circular = origin && error instanceof UnresolvedName &&
      error.global && error.definitionId === origin.id;
    for (let step = cause; origin && step && !circular; step = step.cause)
      circular = step.regionId === origin.id;
    const call = node.iteration ?? (typeof node.fn === "object" ? node.fn.name : undefined);
    const argument = highlight === "operator" && call && builtins.has(call) && node.args?.length === 1;
    const focus = argument ? node.args![0] : node;
    const operator = !argument && highlight === "operator" && !!node.op;
    throw new TracedError(
      {
        regionId: site.regionId,
        message: circular && origin
          ? "Dependência circular durante a avaliação da global " + origin.name + "."
          : message(error),
        cause,
        formula: tex(site.root, undefined, false, 0, "dot", false, false, {
          node: focus,
          operator,
        }),
        detail: argument
          ? "Argumento de " + call
          : call
            ? "Chamada de " + call
            : operator
              ? "Operador " + node.op
              : node.name?.replace(/^[uv]__/, ""),
      },
      error instanceof UnresolvedName ? error : undefined,
    );
  }
}
export interface Result extends DefinitionReferences {
  name?: string;
  scope?: "global";
  evaluate?: boolean;
  latex: string;
  spokenExpression?: string;
  printTerms?: string[];
  printSubstitution?: string[];
  value?: Value;
  hasValue?: boolean;
  disabled?: boolean;
  number?: number;
  unit?: string;
  temperatureKind?: Temperature["kind"];
  branches?: BranchChoice[];
  roots?: RootReport[];
  systems?: LinearSystemReport[];
  display?: string;
  collectionLatex?: string;
  matrixSize?: { height: number; width: number };
  substitution?: string;
  error?: string;
  unresolved?: { symbol: string; regionId: string; definitionId?: string };
  diagnostic?: DiagnosticStep;
  plot?: Curve;
  plotSeries?: EvaluatedSeries[];
  table?: TableData;
  verification?: VerificationReport;
}
export interface EvaluatedSeries {
  configuration: PlotSeries;
  curve?: Curve;
  error?: string;
}
export interface Curve {
  domain: readonly [number, number];
  evaluations: number;
  pairs: number;
  limited: boolean;
  points: (readonly [number, number] | null)[];
  branches?: (readonly BranchChoice[] | null)[];
  xUnit: string;
  yUnit: string;
}
export const numberText = (n: number, precision = 4) =>
  new Intl.NumberFormat("pt-BR", {
    maximumSignificantDigits: precision,
    useGrouping: false,
    notation:
      n !== 0 && (Math.abs(n) < 0.0001 || Math.abs(n) >= 1e8)
        ? "scientific"
        : "standard",
  }).format(Object.is(n, -0) ? 0 : n);
export const unitText = (u: string) =>
  u
    .replaceAll("*", "·")
    .replace(/(?<=[a-zA-Z]) (?=[a-zA-Z])/g, "·")
    .replaceAll("^2", "²")
    .replaceAll("^3", "³")
    .replaceAll("^4", "⁴")
    .replace(/\s*\/\s*/g, "/");
export const quantityText = (n: number, u: string, precision = 12) =>
  numberText(n, precision) + (u ? " " + unitText(u) : "");
export function spokenEquation(block: Equation, result?: Result) {
  const expression = result?.spokenExpression ??
    (block.sourceFormat === "latex" ? "Rascunho na notação matemática" :
      block.source.trim() ? "Expressão " + block.source : "Equação vazia");
  if (block.disabled) return `Equação desativada. ${block.source}`;
  if (result?.error) return `${expression}. Erro. ${result.error}`;
  if (result?.number !== undefined)
    return `${expression}. Resultado ${numberText(result.number, block.precision)}${result.unit ? ". Unidade " + speakUnit(result.unit) : ""}.`;
  return result?.display ? `${expression}. Resultado ${result.display}.` : expression + ".";
}
const isUnit = (a: Value): a is Unit =>
  typeof a === "object" && a !== null && "isUnit" in a && a.isUnit === true;
export interface VectorValue {
  kind: "vector";
  elements: readonly Quantity[];
}
const isVector = (a: Value): a is VectorValue =>
  typeof a === "object" && a !== null && "kind" in a && a.kind === "vector";
const isMatrix = (a: Value): a is MatrixValue =>
  typeof a === "object" && a !== null && "kind" in a && a.kind === "matrix";
function scalar(
  value: Value,
  message = "Esta operação requer valores escalares. Selecione um elemento da coleção.",
): Quantity {
  if (isVector(value) || isMatrix(value)) throw new Error(message);
  return value;
}
function vector(elements: Quantity[]): VectorValue {
  const first = elements[0];
  elements.forEach((element, i) => {
    if (!compatibleQuantity(first, element))
      throw new Error(
        `O elemento ${i + 1} do vetor deve usar uma unidade compatível com o primeiro.`,
      );
  });
  return { kind: "vector", elements };
}
function productSum(a: readonly Quantity[], b: readonly Quantity[]) {
  let sum = finite(operate("*", [a[0], b[0]]));
  for (let i = 1; i < a.length; i++)
    sum = finite(operate("+", [sum, finite(operate("*", [a[i], b[i]]))]));
  return sum;
}
function includesAbsoluteTemperature(values: Quantity[]) {
  return values.some((value) => isTemperature(value) && value.kind === "absolute");
}
function dot(a: VectorValue, b: VectorValue): Quantity {
  if (a.elements.length !== b.elements.length)
    throw new Error(
      `O produto escalar exige comprimentos iguais. Recebidos ${a.elements.length} e ${b.elements.length}.`,
    );
  if (includesAbsoluteTemperature([a.elements[0], b.elements[0]]))
    throw new Error("Use variações de temperatura no produto escalar.");
  return productSum(a.elements, b.elements);
}
function indexOffset(index: Value, indexBase: IndexBase, size: number, axis?: "linha" | "coluna") {
  const label = axis ? " da " + axis : " do vetor";
  if (typeof index !== "number" || !Number.isSafeInteger(index))
    throw new Error("O índice" + label + " deve ser um número inteiro adimensional.");
  const offset = index - indexBase;
  if (offset < 0 || offset >= size)
    throw new Error(
      "Índice" + (axis ? label : "") + " " + index + " fora do intervalo de " +
      indexBase + " a " + (indexBase + size - 1) + ".",
    );
  return offset;
}
function element(collection: Value, indices: Value[], indexBase: IndexBase): Quantity {
  if (isVector(collection)) {
    if (indices.length !== 1) throw new Error("Use um único índice para acessar um vetor.");
    return collection.elements[indexOffset(indices[0], indexBase, collection.elements.length)];
  }
  if (isMatrix(collection)) {
    if (indices.length !== 2) throw new Error("Informe os índices da linha e da coluna da matriz.");
    const [row, column] = indices;
    return collection.rows[indexOffset(row, indexBase, collection.rows.length, "linha")]
      [indexOffset(column, indexBase, collection.rows[0].length, "coluna")];
  }
  throw new Error("O índice entre colchetes deve acessar um vetor ou uma matriz.");
}
function matrixQuantities(rows: Quantity[][], indexBase: IndexBase): MatrixValue {
  const first = rows[0][0];
  rows.forEach((row, i) => row.forEach((value, j) => {
    if (!compatibleQuantity(first, value))
      throw new Error("A célula [" + (i + indexBase) + "; " + (j + indexBase) +
        "] deve usar uma unidade compatível com a primeira célula.");
  }));
  return matrix(rows);
}
function collectionFunction(name: string, args: Value[], indexBase: IndexBase): MatrixValue {
  const value = args[0];
  if (args.length !== (name === "transposta" ? 1 : 2) || !isMatrix(value))
    throw new Error(name === "transposta"
      ? "Use transposta(matriz)."
      : "Use " + name + "(matriz; índice).");
  if (name === "transposta") return transpose(value);
  const rows = value.rows;
  if (name === "linha")
    return matrix([rows[indexOffset(args[1], indexBase, rows.length, "linha")]]);
  const column = indexOffset(args[1], indexBase, rows[0].length, "coluna");
  return matrix(rows.map((row) => [row[column]]));
}
function assignmentValues(value: Value, targets: string[]): readonly Quantity[] {
  const values = isVector(value) ? value.elements
    : isMatrix(value) && value.rows.length === 1 ? value.rows[0]
    : isMatrix(value) && value.rows[0].length === 1 ? value.rows.map((row) => row[0])
    : undefined;
  if (!values || values.length !== targets.length)
    throw new Error("Atribuição conjunta exige um vetor, uma linha ou uma coluna com " +
      targets.length + " valores. As definições anteriores foram mantidas.");
  return values;
}
function columnElements(value: Value): readonly Quantity[] | undefined {
  if (isVector(value)) return value.elements;
  if (isMatrix(value) && value.rows[0].length === 1)
    return value.rows.map((row) => row[0]);
}
function baseCoordinate(q: Quantity): number {
  return isTemperature(q) ? q.kelvin : isUnit(q) ? q.value : q;
}
function unitReference(q: Quantity): Scalar {
  if (isTemperature(q)) return math.unit(thermalFactor(q), "K");
  return isUnit(q) ? math.unit(1, q.formatUnits()) : 1;
}
function solveWorksheetLinear(
  args: Value[],
  budget: { left: number },
  reports?: LinearSystemReport[],
): MatrixValue {
  const [k, rhs] = args;
  if (args.length !== 2 || !isMatrix(k))
    throw new Error("Use resolverLinear(K; F) com uma matriz de coeficientes K.");
  const f = columnElements(rhs);
  if (!f) throw new Error("Informe F como vetor ou como matriz de uma coluna.");
  if (includesAbsoluteTemperature([k.rows[0][0], f[0]]))
    throw new Error("Use variações de temperatura em K ou F, em vez de temperaturas absolutas.");

  const order = k.rows.length;
  budget.left -= Math.ceil((order ** 3 + order ** 2) / 4);
  if (budget.left < 0) throw new Error("Sistema linear excede o limite de complexidade.");
  const coefficients = k.rows.map((row) => row.map(baseCoordinate));
  const terms = f.map(baseCoordinate);
  const { solution, reciprocalCondition } = solveLinearSystem(coefficients, terms);
  const fReference = unitReference(f[0]), kReference = unitReference(k.rows[0][0]);
  const quotient = math.divide(fReference, kReference);
  const unit = isUnit(quotient) ? quotient.toSI().formatUnits() : "";
  const values = solution.map((x) => unit ? finite(math.unit(x, unit)) : x);
  const audit = linearResidual(coefficients, terms, values.map(baseCoordinate));
  const factor = typeof fReference === "number" ? fReference : fReference.value;
  const residual = audit.residual.map((r) => r / factor);
  const residualNorm = audit.residualNorm / factor;
  if (!residual.every(Number.isFinite) || !Number.isFinite(residualNorm))
    throw new Error("O resíduo ultrapassou a faixa numérica na unidade de F.");
  reports?.push({
    order, reciprocalCondition, residual, residualNorm,
    residualUnit: measure(f[0]).u, scaledResidual: audit.scaledResidual,
  });
  return matrix(values.map((x) => [x]));
}
function finiteScalar(a: Scalar): Scalar {
  const n = typeof a === "number" ? a : isUnit(a) ? a.value : NaN;
  if (!Number.isFinite(n))
    throw new Error("O cálculo não tem resultado real finito.");
  return isUnit(a) && a.dimensions.every((d) => Math.abs(d) < 1e-12) ? n : a;
}
function finite(a: Quantity): Quantity {
  if (isTemperature(a)) return a;
  const v = finiteScalar(a);
  return isUnit(v) && v.equalBase(kelvinUnit)
    ? thermalValue(v.value, { kind: "difference", scale: "K" })
    : v;
}
function numeric(a: Quantity): number {
  const v = finite(a);
  if (typeof v !== "number")
    throw new Error("A função requer um valor adimensional.");
  return v;
}
function predicate(value: Value) {
  if (typeof value !== "number")
    throw new Error("A condição requer um valor adimensional.");
  return value !== 0;
}
export function measure(value: Quantity, target = "", units?: UnitRegistry) {
  const v = finite(value);
  const requested = target.trim();
  const temp = thermalUnit(thermalNotation(requested));
  if (isTemperature(v)) {
    if (!requested || temp) return measureTemperature(v, temp);
    if (v.kind === "absolute" || !units)
      throw new Error("A unidade de saída precisa ser uma escala de temperatura.");
  } else if (temp) {
    throw new Error(`Unidade de saída incompatível: ${dimensionText(v)} e dimensão de temperatura (${requested}).`);
  }
  if (!requested) {
    if (typeof v === "number") return { n: v, u: "" };
    if (isTemperature(v)) return measureTemperature(v);
    const u = v.formatUnits();
    return { n: v.toNumber(u), u };
  }
  const quantity = isTemperature(v) ? math.unit(v.kelvin, "K") : v;
  let scale: Scalar;
  try {
    scale = unitScale(requested, units?.lookup);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Unidade de saída desconhecida ou inválida: ${requested}. ${detail}`);
  }
  const u = requested === "1" ? "" : requested;
  let converted: number;
  if (typeof quantity === "number" && typeof scale === "number") converted = quantity / scale;
  else if (isUnit(quantity) && isUnit(scale) && quantity.equalBase(scale)) converted = quantity.value / scale.value;
  else throw new Error(`Unidade de saída incompatível: a grandeza tem dimensão ${dimensionText(quantity)} e a saída pede ${dimensionText(scale)}.`);
  if (!Number.isFinite(converted)) throw new Error(`Resultado fora do intervalo numérico em ${requested}.`);
  return { n: converted, u };
}
function scalarOperation(op: string, args: Scalar[]): Scalar {
  const [a, b] = args;
  switch (op) {
    case "+":
      return args.length === 1 ? a : math.add(a, b);
    case "-":
      return args.length === 1 ? math.unaryMinus(a) : math.subtract(a, b);
    case "*":
      return math.multiply(a, b);
    case "/":
      return math.divide(a, b);
    case "^":
      return math.pow(a, numeric(b));
    default:
      throw new Error("Operador fora do conjunto numérico desta versão.");
  }
}
const compareScalars = {
  "==": math.equal,
  "!=": (left: Scalar, right: Scalar) => !math.equal(left, right),
  "<": math.smaller,
  "<=": math.smallerEq,
  ">": math.larger,
  ">=": math.largerEq,
};
function compare(op: string, a: Quantity, b: Quantity): number {
  if (isTemperature(a) || isTemperature(b)) {
    if (!isTemperature(a) || !isTemperature(b))
      throw new Error("Grandezas incompatíveis na comparação. Confira as dimensões.");
    if (a.kind !== b.kind)
      throw new Error("Compare duas temperaturas absolutas ou duas variações.");
    return compare(op, a.kelvin, b.kelvin);
  }
  return compareScalars[op as keyof typeof compareScalars](a, b) ? 1 : 0;
}
function asScalar(value: Quantity): Scalar {
  if (!isTemperature(value)) return value;
  if (value.kind === "absolute" && value.scale !== "K")
    throw new Error(
      "Em produtos e quocientes com outras grandezas, use temperatura absoluta em kelvin ou uma variação com Δ.",
    );
  return math.unit(value.kelvin, "K");
}
function operate(op: string, args: Quantity[]): Quantity {
  const [a, b] = args;
  if (comparisons.has(op)) return compare(op, a, b);
  if (!isTemperature(a) && !isTemperature(b))
    return scalarOperation(op, args as Scalar[]);
  if (args.length === 1 && isTemperature(a)) {
    if (op === "+") return a;
    if (a.kind === "absolute")
      throw new Error(
        "Não se pode inverter o sinal de uma temperatura absoluta.",
      );
    return thermalValue(-a.kelvin, a);
  }
  if (op === "+" || op === "-") {
    if (!isTemperature(a) || !isTemperature(b))
      throw new Error(
        "Temperatura e grandeza de outra dimensão são incompatíveis nesta operação.",
      );
    return combineTemperatures(op, a, b);
  }
  if (isTemperature(a) && typeof b === "number" && (op === "*" || op === "/"))
    return thermalValue(op === "*" ? a.kelvin * b : a.kelvin / b, a);
  if (typeof a === "number" && isTemperature(b) && op === "*")
    return thermalValue(a * b.kelvin, b);
  return scalarOperation(op, args.map(asScalar));
}
function builtin(name: string, args: Quantity[]): Quantity {
  if (["min", "max"].includes(name)) {
    if (!args.length) throw new Error("Informe os argumentos da função.");
    return args.reduce((a, b) => {
      if (isTemperature(a) || isTemperature(b)) {
        if (!isTemperature(a) || !isTemperature(b) || a.kind !== b.kind)
          throw new Error(
            "Compare duas temperaturas absolutas ou duas variações.",
          );
        return (name === "min" ? a.kelvin <= b.kelvin : a.kelvin >= b.kelvin)
          ? a
          : b;
      }
      const delta = finiteScalar(math.subtract(a, b));
      const n = typeof delta === "number" ? delta : delta.value;
      return (name === "min" ? n <= 0 : n >= 0) ? a : b;
    });
  }
  if (args.length !== 1) throw new Error("Esta função recebe um argumento.");
  const a = args[0];
  if (isTemperature(a)) {
    if (name === "abs") return thermalValue(Math.abs(a.kelvin), a);
    throw new Error(
      "Esta função não aceita temperaturas ou variações de temperatura.",
    );
  }
  if (name === "abs") return math.abs(a);
  if (name === "sqrt") return math.sqrt(a);
  if (["sin", "cos", "tan"].includes(name)) {
    const angle = isUnit(a) ? measure(a, "rad").n : numeric(a);
    return name === "sin"
      ? Math.sin(angle)
      : name === "cos"
        ? Math.cos(angle)
        : Math.tan(angle);
  }
  return name === "exp"
    ? Math.exp(numeric(a))
    : name === "log"
      ? Math.log10(numeric(a))
      : Math.log(numeric(a));
}
class UnresolvedName extends Error {
  constructor(
    readonly symbol: string,
    readonly definitionId?: string,
    readonly global = false,
  ) {
    super(
      global
        ? `Referência antecipada à definição global de ${symbol}.`
        : `${symbol} ainda não foi definido nesta posição da folha.`,
    );
  }
}
function recordDefinition(
  refs: DefinitionReferences,
  name: string,
  id: string,
) {
  if (!id) return;
  refs.dependencies.set(name, id);
  refs.definitionIds.add(id);
}
function recordSymbol(refs: DefinitionReferences, use: SymbolUse) {
  if (
    !refs.symbols.some(
      (s) =>
        s.name === use.name &&
        s.role === use.role &&
        s.definitionId === use.definitionId &&
        s.explicit === use.explicit,
    )
  )
    refs.symbols.push(use);
}
function symbol(name: string, scope: Scope, refs: DefinitionReferences): Value {
  if (name.startsWith("u__")) {
    recordSymbol(refs, { name: name.slice(3), role: "unit", explicit: true });
    return unitQuantity(name.slice(3), scope.units);
  }
  const explicit = name.startsWith("v__");
  if (explicit) name = name.slice(3);
  const binding = scope.get(name);
  if (binding) {
    if (binding.pending) {
      recordSymbol(refs, {
        name,
        role: "unresolved",
        definitionId: binding.id,
        explicit,
        ...(binding.scope ? { scope: binding.scope } : {}),
      });
      throw new UnresolvedName(name, binding.id, binding.scope === "global");
    }
    recordSymbol(refs, {
      name,
      role: binding.id ? "variable" : "parameter",
      ...(binding.id ? { definitionId: binding.id } : {}),
      explicit,
      ...(binding.scope ? { scope: binding.scope } : {}),
    });
    recordDefinition(refs, name, binding.id);
    if (binding.error)
      throw new InvalidBinding(
        binding.disabled ? `A definição de ${name} está desativada.` : `A definição de ${name} contém erro.`,
        binding.diagnostic,
      );
    if (binding.value === undefined)
      throw new InvalidBinding(`Informe os argumentos de ${name}.`);
    return binding.value;
  }
  if (!explicit && constants.has(name)) {
    recordSymbol(refs, { name, role: "constant" });
    return constants.get(name)!;
  }
  if (!explicit && (isUnitName(name) || scope.units?.names.has(name))) {
    recordSymbol(refs, { name, role: "unit", explicit: false });
    return unitQuantity(name, scope.units);
  }
  recordSymbol(refs, { name, role: "unresolved", explicit });
  throw new UnresolvedName(name);
}
function readColumn(id: string, scope: Scope, refs: DefinitionReferences): Value {
  const binding = scope.get(TABLE_FUNCTION + ":" + id);
  recordSymbol(refs, { name: TABLE_FUNCTION, role: "builtin" });
  if (!binding) {
    recordSymbol(refs, { name: id, role: "unresolved" });
    throw new InvalidBinding("Coluna de tabela indisponível. Confira a referência " + id + ".");
  }
  recordSymbol(refs, { name: id, role: "variable", definitionId: binding.id });
  recordDefinition(refs, id, binding.id);
  if (binding.value === undefined)
    throw new InvalidBinding(binding.error!, binding.diagnostic);
  return binding.value;
}

function resolveFunction(
  name: string,
  scope: Scope,
  refs: DefinitionReferences,
) {
  const binding = scope.get(name);
  recordSymbol(refs, {
    name,
    role: !binding || binding.pending ? "unresolved" : "function",
    ...(binding?.id ? { definitionId: binding.id } : {}),
    ...(binding?.scope ? { scope: binding.scope } : {}),
  });
  if (!binding || binding.pending)
    throw new UnresolvedName(name, binding?.id, binding?.scope === "global");
  recordDefinition(refs, name, binding.id);
  if (!binding.fn || binding.error)
    throw new InvalidBinding(
      binding.disabled ? `A função ${name} está desativada.` : `Função ${name} indisponível nesta posição.`,
      binding.diagnostic,
    );
  return binding.fn;
}
function rootTarget(args: readonly MathNode[]) {
  if (args.length !== 5)
    throw new InvalidBinding("Use raiz(função; inferior; superior; tolerância em x; limite de iterações).");
  const target = args[0];
  if (target.type !== "SymbolNode" || !identifier.test(target.name!) || reservedName(target.name!))
    throw new InvalidBinding("O primeiro argumento de raiz deve ser o nome de uma função definida na folha.");
  return target.name!;
}
function resolveRootFunction(name: string, scope: Scope, refs: DefinitionReferences) {
  const fn = resolveFunction(name, scope, refs);
  if (fn.params.length !== 1)
    throw new InvalidBinding("A função " + name + " deve ter um único parâmetro para a bisseção.");
  return fn;
}
function compatibleQuantity(a: Quantity, b: Quantity): boolean {
  if (typeof a === "number") return typeof b === "number";
  return isTemperature(a)
    ? isTemperature(b) && a.kind === b.kind
    : isUnit(b) && a.equalBase(b);
}
function interpolateWorksheet(
  args: readonly Value[],
  nodes: readonly MathNode[],
  indexBase: IndexBase,
  budget: { left: number },
  site: EvaluationSite,
): Quantity {
  if (args.length !== 3)
    throw new Error("Use interpolar(abscissas; ordenadas; consulta).");

  const checkArgument = <T>(index: number, validate: () => T) =>
    atNode(site, nodes[index], validate, "expression");
  const xs = checkArgument(0, () => {
    const column = columnElements(args[0]);
    if (!column) throw new Error("Informe as abscissas em um vetor ou em uma matriz de uma coluna.");
    if (column.length < 2) throw new Error("A interpolação requer pelo menos dois pares de pontos.");
    return column;
  });
  const ys = checkArgument(1, () => {
    const column = columnElements(args[1]);
    if (!column) throw new Error("Informe as ordenadas em um vetor ou em uma matriz de uma coluna.");
    if (column.length !== xs.length)
      throw new Error(`Abscissas e ordenadas devem ter o mesmo comprimento. Recebidos ${xs.length} e ${column.length}.`);
    return column;
  });
  budget.left -= xs.length;
  if (budget.left < 0) throw new Error("A interpolação excede o limite de complexidade.");

  const coordinates = xs.map(baseCoordinate);
  checkArgument(0, () => {
    for (let i = 1; i < coordinates.length; i++) {
      const indices = `${i - 1 + indexBase} e ${i + indexBase}`;
      if (coordinates[i] === coordinates[i - 1])
        throw new Error(`Abscissas repetidas nos índices ${indices}.`);
      if (coordinates[i] < coordinates[i - 1])
        throw new Error(`As abscissas devem ser estritamente crescentes. Confira os índices ${indices}.`);
    }
  });

  const last = coordinates.length - 1;
  const lower = coordinates[0], upper = coordinates[last];
  const x = checkArgument(2, () => {
    const query = scalar(args[2], "A consulta da interpolação deve ser escalar.");
    if (!compatibleQuantity(xs[0], query))
      throw new Error("A consulta deve ter dimensão compatível com a das abscissas.");
    const n = baseCoordinate(query);
    // Accept a small rounding difference outside the domain after converting
    // units. A representable point inside the domain always stays in its segment.
    const near = (edge: number, neighbor: number) =>
      Math.abs(n - edge) <= Math.min(
        Math.abs(neighbor - edge) / 8,
        4 * Number.EPSILON * Math.abs(edge),
      );
    if (n < lower || n > upper) {
      if (n < lower && near(lower, coordinates[1])) return lower;
      if (n > upper && near(upper, coordinates[last - 1])) return upper;
      const first = measure(xs[0]), end = measure(xs[last]);
      throw new Error(
        `Consulta fora do domínio de ${quantityText(first.n, first.u)} a ${quantityText(end.n, end.u)} (extremos inclusos).`,
      );
    }
    return n;
  });

  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const middle = Math.floor((lo + hi) / 2);
    if (coordinates[middle] <= x) lo = middle;
    else hi = middle;
  }
  const a = coordinates[lo], b = coordinates[hi];
  const yLeft = baseCoordinate(ys[lo]), yRight = baseCoordinate(ys[hi]);
  const span = b - a;
  const scale = Number.isFinite(span) ? 1 : 0.5;
  const distance = b * scale - a * scale;
  // Compute both weights from distances. Subtracting a weight near one
  // from one can lose the contribution of the other point.
  const fromLeft = (x * scale - a * scale) / distance;
  const fromRight = (b * scale - x * scale) / distance;
  const change = yRight - yLeft;
  // Use the nearer endpoint when the difference fits and a weighted sum
  // when the difference overflows. Both forms stay inside the segment.
  const value = !Number.isFinite(change)
    ? fromRight * yLeft + fromLeft * yRight
    : fromLeft <= fromRight ? yLeft + fromLeft * change : yRight - fromRight * change;
  const first = ys[0];
  if (isTemperature(first)) {
    const sample = x === a ? ys[lo] : x === b ? ys[hi] : undefined;
    if (sample !== undefined && isTemperature(sample) && sample.scale === first.scale)
      return sample;
    return thermalValue(value, first);
  }
  if (isUnit(first)) {
    const result = first.clone();
    result.value = value;
    return finite(result);
  }
  return finite(value);
}

function solveWorksheetRoot(
  name: string,
  evaluate: (x: Quantity) => Value,
  args: readonly Value[],
  reports?: RootReport[],
): Quantity {
  const lower = scalar(args[0], "O extremo inferior deve ser escalar.");
  const upper = scalar(args[1], "O extremo superior deve ser escalar.");
  const tolerance = scalar(args[2], "A tolerância em x deve ser escalar.");
  const maxIterations = args[3];
  if (typeof maxIterations !== "number")
    throw new Error("O limite de iterações deve ser um número inteiro adimensional.");
  if (!compatibleQuantity(lower, upper))
    throw new Error("Os extremos do intervalo devem ter unidades compatíveis.");

  const lo = measure(lower);
  const hi = measure(upper, lo.u);
  const domainThermal = isTemperature(lower) ? lower : undefined;
  if (domainThermal) {
    if (!isTemperature(tolerance) || tolerance.kind !== "difference")
      throw new Error("Informe a tolerância em x como uma variação de temperatura (Δ).");
  } else if (!compatibleQuantity(lower, tolerance)) {
    throw new Error("A tolerância em x deve usar uma unidade compatível com a do intervalo.");
  }
  const tol = measure(tolerance, domainThermal
    ? thermalSymbol({ kind: "difference", scale: domainThermal.scale })
    : lo.u);
  const scale = lo.u && !domainThermal ? unitScale(lo.u) : null;
  function at(x: number): Quantity {
    // Use the original quantities at the bounds to avoid rounding an exact endpoint.
    if (x === lo.n) return lower;
    if (x === hi.n) return upper;
    return domainThermal ? temperatureAt(x, domainThermal)
      : scale !== null ? finite(math.multiply(x, scale)) : x;
  }
  let reference: Quantity | undefined;
  let residueUnit = "";
  const search = bisect((x) => {
    try {
      const residue = scalar(evaluate(at(x)), "A função deve retornar um resíduo escalar.");
      if (isTemperature(residue) && residue.kind === "absolute")
        throw new Error("Use uma variação de temperatura (Δ), não uma temperatura absoluta, como resíduo.");
      if (reference === undefined) {
        reference = residue;
        const first = measure(residue);
        residueUnit = first.u;
        return first.n;
      }
      if (!compatibleQuantity(reference, residue))
        throw new Error("A função deve retornar resíduos de unidades compatíveis em todo o intervalo.");
      return measure(residue, residueUnit).n;
    } catch (error) {
      throw new InvalidBinding(
        "Falha ao avaliar " + name + "(" + quantityText(x, lo.u) + "). " + message(error),
        error instanceof TracedError ? error.step : undefined,
      );
    }
  }, lo.n, hi.n, tol.n, maxIterations);
  reports?.push({
    functionName: name, domainUnit: lo.u, residueUnit, tolerance: tol.n,
    toleranceUnit: tol.u, search, maxIterations,
  });
  if (search.status === "same-sign") {
    const [a, b] = search.endpoints.map(({ x, y }) =>
      name + "(" + quantityText(x, lo.u) + ") = " + quantityText(y, residueUnit));
    throw new Error(
      "Sem mudança de sinal. " + a + " e " + b +
      " têm o mesmo sinal. A bisseção exige sinais opostos ou um zero em um extremo e pode não detectar uma raiz tangente.",
    );
  }
  if (search.status === "iteration-limit")
    throw new Error("A bisseção não convergiu. Limite de iterações atingido (" + maxIterations +
      "). A estimativa não foi usada como resultado.");
  if (search.status === "precision-limit")
    throw new Error("A precisão numérica impediu atingir a tolerância em x. A estimativa não foi usada como resultado.");
  return at(search.estimate.x);
}
function makeRange(first: Quantity, step: Quantity, limit: Quantity, stepFromSecond = false) {
  const stepMatches = isTemperature(first)
    ? isTemperature(step) && step.kind === "difference"
    : compatibleQuantity(first, step);
  if (!stepMatches)
    throw new Error("O passo precisa ter a dimensão dos extremos. Para temperaturas use uma variação (Δ).");
  const { count, reachesLimit } = rangeLength(
    baseCoordinate(first), baseCoordinate(step), baseCoordinate(limit), stepFromSecond,
  );
  return {
    count,
    at(position: number) {
      if (position === 0) return first;
      if (reachesLimit && position === count - 1) return limit;
      const displacement = finite(operate("*", [position, step]));
      return finite(operate("+", [first, displacement]));
    },
  };
}

function evaluateIteration(
  name: IterationName,
  parts: ReturnType<typeof iterationParts>,
  evaluate: (node: MathNode, bindings: Scope) => Value,
  scope: Scope,
  budget: { left: number },
  indexBase: IndexBase,
  site: EvaluationSite,
): Value {
  const { indices, inputs, body } = parts;
  const local = body ? copyScope(scope) : scope;
  const readScalar = (node: MathNode) => scalar(evaluate(node, scope));
  function spend(count: number) {
    budget.left -= count;
    if (budget.left < 0) throw new Error("A iteração excede o limite de complexidade.");
  }
  function sum(count: number, term: (position: number) => Quantity) {
    spend(count);
    const first = term(0);
    if (count === 1) return first;
    const focus = body ?? inputs[0];
    let total = baseCoordinate(first), correction = 0;
    for (let position = 1; position < count; position++) {
      const value = term(position);
      atNode(site, focus, () => {
        if (!compatibleQuantity(first, value))
          throw new Error(`A parcela ${position + 1} tem dimensão incompatível com a primeira parcela do somatório.`);
        if (isTemperature(first) && first.kind === "absolute")
          throw new Error("Não é possível somar duas temperaturas absolutas. Some uma variação a uma temperatura.");
        const addend = baseCoordinate(value);
        const next = total + addend;
        if (!Number.isFinite(next))
          throw new Error("O somatório ultrapassou a faixa numérica.");
        // Neumaier compensation recovers rounding losses even when a large
        // addend cancels the running total and only the small terms remain.
        correction += Math.abs(total) >= Math.abs(addend)
          ? (total - next) + addend
          : (addend - next) + total;
        total = next;
      });
    }
    return atNode(site, focus, () => {
      const value = total + correction;
      if (isTemperature(first)) return thermalValue(value, first);
      if (!isUnit(first)) return finite(value);
      // Unit.value already holds the base coordinate, independently of the
      // display unit that the first term contributes to the sum.
      const quantity = first.clone();
      quantity.value = value;
      return finite(quantity);
    });
  }
  function bind(position: number, value: Quantity) {
    local.set(indices[position], { id: "", value });
  }
  if (name === "matriz") {
    const cell = body!;
    const size = (node: MathNode, label: string) => atNode(site, node, () => {
      const value = readScalar(node);
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_MATRIX_SIDE)
        throw new Error(`O número de ${label} deve ser um inteiro de 1 a ${MAX_MATRIX_SIDE}.`);
      return value;
    });
    const height = size(inputs[0], "linhas");
    const width = size(inputs[1], "colunas");
    spend(height * width);
    const rows = Array.from({ length: height }, (_, row) => {
      bind(0, row + indexBase);
      return Array.from({ length: width }, (_, column) => {
        bind(1, column + indexBase);
        return atNode(site, cell, () => scalar(evaluate(cell, local)));
      });
    });
    return atNode(site, cell, () => matrixQuantities(rows, indexBase));
  }
  if (inputs.length === 1) {
    const values = atNode(site, inputs[0], () => {
      const value = evaluate(inputs[0], scope);
      if (!isVector(value)) throw new Error("O somatório precisa de um vetor ou intervalo.");
      return value.elements;
    });
    return sum(values.length, (position) => {
      if (!body) return values[position];
      bind(0, values[position]);
      return atNode(site, body, () => scalar(evaluate(body, local)));
    });
  }
  const first = atNode(site, inputs[0], () => readScalar(inputs[0]));
  const second = atNode(site, inputs[1], () => readScalar(inputs[1]));
  const limit = atNode(site, inputs[2], () => {
    const value = readScalar(inputs[2]);
    if (!compatibleQuantity(first, value)) throw new Error("Os extremos do intervalo precisam ter dimensões compatíveis.");
    return value;
  });
  const range = atNode(site, inputs[1], () => {
    if (name !== "intervalo") return makeRange(first, second, limit);
    if (!compatibleQuantity(first, second))
      throw new Error("Os dois primeiros termos do intervalo precisam ter dimensões compatíveis.");
    return makeRange(first, finite(operate("-", [second, first])), limit, true);
  });
  if (!body) {
    spend(range.count);
    return atNode(site, inputs[1], () =>
      vector(Array.from({ length: range.count }, (_, position) => range.at(position))),
    );
  }
  return sum(range.count, (position) => {
    bind(0, atNode(site, inputs[1], () => range.at(position)));
    return atNode(site, body, () => scalar(evaluate(body, local)));
  });
}

function visit(
  node: MathNode,
  scope: Scope,
  refs: DefinitionReferences,
  budget: { left: number },
  indexBase: IndexBase,
  site: EvaluationSite,
  depth = 0,
): Value {
  return atNode(site, node, () => {
    if (--budget.left < 0 || depth > 64)
      throw new Error("Expressão excede o limite de complexidade.");
    const next = (n: MathNode) =>
      visit(n, scope, refs, budget, indexBase, site, depth + 1);
    if (node.type === "ParenthesisNode") return next(node.content!);
    if (node.type === "ConstantNode") {
      if (typeof node.value !== "number")
        throw new Error("Somente constantes numéricas são aceitas.");
      return finite(node.value);
    }
    if (node.type === "SymbolNode") return symbol(node.name!, scope, refs);
    if (node.piecewise) {
      const args = node.args!;
      let index = 0;
      for (; index < args.length - 1; index += 2) {
        if (atNode(site, args[index], () => predicate(next(args[index])))) break;
      }
      const fallback = index === args.length - 1;
      site.branches?.push({
        regionId: site.regionId,
        branch: fallback ? null : index / 2 + 1,
      });
      return next(args[fallback ? index : index + 1]);
    }
    if (node.type === "ArrayNode") {
      const rows = matrixNodes(node);
      if (rows)
        return matrixQuantities(rows.map((row, i) => row.map((cell, j) =>
          scalar(next(cell), "A célula [" + (i + indexBase) + "; " + (j + indexBase) +
            "] deve ser uma grandeza escalar."),
        )), indexBase);
      return vector(node.items!.map((item) =>
        scalar(next(item), "Cada elemento do vetor deve ser uma grandeza escalar."),
      ));
    }
    if (node.type === "AccessorNode")
      return element(next(node.object!), node.index!.dimensions.map(next), indexBase);
    if (node.type === "OperatorNode") {
      const [left, right] = node.args!;
      if (node.op === "not") return predicate(next(left)) ? 0 : 1;
      if (node.op === "and") return predicate(next(left)) && predicate(next(right)) ? 1 : 0;
      if (node.op === "or") return predicate(next(left)) || predicate(next(right)) ? 1 : 0;
      const values = node.args!.map(next);
      if (node.op === "*" && isVector(values[0]) && isVector(values[1]))
        return dot(values[0], values[1]);
      const [a, b] = values;
      if (node.op === "*" && isMatrix(a) && isMatrix(b)) {
        if (includesAbsoluteTemperature([a.rows[0][0], b.rows[0][0]]))
          throw new Error("Use variações de temperatura no produto matricial.");
        return matrixProduct(a, b, productSum, (operations) => {
          budget.left -= Math.ceil(operations / 4);
          if (budget.left < 0) throw new Error("Produto matricial excede o limite de complexidade.");
        });
      }
      const args = values.map((value) => scalar(value));
      // Attaching a scale to a coordinate (20 °C) differs from multiplying a
      // temperature variable by a scalar, which acts on its value in kelvin.
      if (
        node.op === "*" &&
        typeof args[0] === "number" &&
        right?.type === "SymbolNode" &&
        isTemperature(args[1])
      ) {
        const name = right.name!;
        const unit = name.startsWith("u__")
          ? thermalUnit(name.slice(3))
          : !scope.has(name)
            ? thermalUnit(name)
            : undefined;
        if (unit) return temperatureAt(args[0], unit);
      }
      return finite(operate(node.op!, args));
    }
    if (node.type === "FunctionNode" && typeof node.fn === "object") {
      const name = node.fn.name;
      const column = tableColumnId(node);
      if (column) return readColumn(column, scope, refs);
      if (node.iteration) {
        recordSymbol(refs, { name: node.iteration, role: "builtin" });
        return evaluateIteration(
          node.iteration,
          iterationParts(node.iteration, node.args ?? []),
          (part, bindings) => visit(part, bindings, refs, budget, indexBase, site, depth + 1),
          scope, budget, indexBase, site,
        );
      }
      if (name === ROOT_FUNCTION) {
        recordSymbol(refs, { name, role: "builtin" });
        const target = rootTarget(node.args!);
        const fn = resolveRootFunction(target, scope, refs);
        const args = node.args!.slice(1).map(next);
        const local = copyScope(fn.scope);
        const sampleSite = {
          regionId: fn.id, root: fn.node, globalOrigin: site.globalOrigin,
        };
        return solveWorksheetRoot(target, (x) => {
          local.set(fn.params[0], { id: "", value: x });
          // Samples share the budget and dependencies, not the display of individual branches.
          return visit(fn.node, local, refs, budget, indexBase, sampleSite, depth + 1);
        }, args, site.roots);
      }
      const args = node.args!.map(next);
      if (builtins.has(name)) {
        recordSymbol(refs, { name, role: "builtin" });
        if (name === LINEAR_FUNCTION) return solveWorksheetLinear(args, budget, site.systems);
        if (name === INTERPOLATION_FUNCTION)
          return interpolateWorksheet(args, node.args!, indexBase, budget, site);
        if ((MATRIX_FUNCTIONS as readonly string[]).includes(name))
          return collectionFunction(name, args, indexBase);
        return finite(builtin(name, args.map((value) => scalar(value))));
      }
      const fn = resolveFunction(name, scope, refs);
      if (args.length !== fn.params.length)
        throw new Error(`${name} requer ${fn.params.length} argumento(s).`);
      const local = copyScope(fn.scope);
      fn.params.forEach((p, i) => local.set(p, { id: "", value: args[i] }));
      return visit(
        fn.node,
        local,
        refs,
        budget,
        indexBase,
        { ...site, regionId: fn.id, root: fn.node },
        depth + 1,
      );
    }
    throw new Error(
      "Use números, grandezas, operações aritméticas e funções escalares.",
    );
  });
}
function references(
  n: MathNode,
  scope: Scope,
  params: string[],
  refs: DefinitionReferences,
  site: EvaluationSite,
  depth = 0,
  deferred = false,
) {
  atNode(site, n, () => {
    if (depth > 64) throw new Error("Expressão muito profunda.");
    function inspect(read: () => unknown) {
      try {
        read();
      } catch (error) {
        if (!deferred || !(error instanceof UnresolvedName || error instanceof InvalidBinding))
          throw error;
      }
    }
    if (
      n.type === "SymbolNode" &&
      !params.includes(n.name!.replace(/^v__/, ""))
    )
      inspect(() => symbol(n.name!, scope, refs));
    else if (
      n.type === "SymbolNode" &&
      params.includes(n.name!.replace(/^v__/, ""))
    )
      recordSymbol(refs, {
        name: n.name!.replace(/^v__/, ""),
        role: "parameter",
        explicit: n.name!.startsWith("v__"),
      });
    else if (n.type === "FunctionNode" && typeof n.fn === "object") {
      const name = n.fn.name;
      const column = tableColumnId(n);
      if (column) {
        inspect(() => readColumn(column, scope, refs));
        return;
      }
      if (n.iteration) {
        const iteration = iterationParts(n.iteration, n.args ?? []);
        recordSymbol(refs, { name: n.iteration, role: "builtin" });
        for (const input of iteration.inputs)
          references(input, scope, params, refs, site, depth + 1, deferred);
        if (iteration.body) {
          const local = copyScope(scope);
          for (const index of iteration.indices) local.set(index, { id: "" });
          references(iteration.body, local, [...params, ...iteration.indices], refs, site, depth + 1, deferred);
        }
        return;
      }
      if (n.piecewise) {
        for (const c of n.args!)
          references(c, scope, params, refs, site, depth + 1, true);
        return;
      }
      if (name === ROOT_FUNCTION) {
        recordSymbol(refs, { name, role: "builtin" });
        inspect(() => resolveRootFunction(rootTarget(n.args!), scope, refs));
        for (const arg of n.args!.slice(1))
          references(arg, scope, params, refs, site, depth + 1, deferred);
        return;
      }
      if (!builtins.has(name)) inspect(() => resolveFunction(name, scope, refs));
      else recordSymbol(refs, { name, role: "builtin" });
    } else if (
      ![
        "SymbolNode",
        "ConstantNode",
        "OperatorNode",
        "ParenthesisNode",
        "ArrayNode",
        "AccessorNode",
      ].includes(n.type)
    )
      throw new Error("Tipo de expressão não suportado.");
    if (
      n.type === "OperatorNode" &&
      !comparisons.has(n.op!) &&
      !["+", "-", "*", "/", "^", "and", "or", "not"].includes(n.op!)
    )
      throw new Error("Operador não suportado.");
    formulaChildren(n).forEach((c, i) =>
      references(c, scope, params, refs, site, depth + 1,
        deferred || (i === 1 && (n.op === "and" || n.op === "or")),
      ),
    );
  });
}
export function texUnit(u: string) {
  return `\\mathrm{${unitText(unitSpelling(u))
    .replace(/[{}\\]/g, "")
    .replaceAll("_", "\\_")
    .replaceAll("·", "\\,")
    .replaceAll("²", "^{2}")
    .replaceAll("³", "^{3}")
    .replaceAll("⁴", "^{4}")}}`;
}
function texNumber(n: number, p = 12) {
  return numberText(n, p)
    .replace(",", "{,}")
    .replace(/E([+-]?\d+)/, "\\times 10^{$1}");
}
export function texValue(n: number, u: string, p = 4) {
  return texNumber(n, p) + (u ? "\\," + texUnit(u) : "");
}
function texVector(items: readonly string[]) {
  return "\\left[" + items.join("\\,;\\,") + "\\right]";
}
function texMatrix(rows: readonly (readonly string[])[]) {
  return "\\begin{bmatrix}" + rows.map((row) => row.join("&")).join("\\\\") + "\\end{bmatrix}";
}
// Input constants must survive a visual edit with every significant digit.
function inputNumber(value: number) {
  return String(value).replace(".", "{,}").replace("e", "\\mathrm{E}");
}
export function tex(
  root: MathNode,
  scope?: Scope,
  replacing = false,
  parent = 0,
  product: Equation["product"] = "dot",
  semantic = false,
  printBreaks = false,
  focus?: { node: MathNode; operator: boolean },
): string {
  let localIndices = new Set<string>();
  function boundBody(body: MathNode, indices: readonly string[]) {
    const prior = localIndices;
    localIndices = new Set([...prior, ...indices]);
    try {
      return write(body);
    } finally {
      localIndices = prior;
    }
  }
  function write(n: MathNode, parent = 0, atLine = false): string {
    const fragment = render(n, parent, atLine);
    return n === focus?.node &&
      !(
        focus.operator &&
        (comparisons.has(n.op!) || ["+", "-", "*"].includes(n.op!)) &&
        n.args?.length === 2
      )
      ? "\\boxed{" + fragment + "}"
      : fragment;
  }
  function render(n: MathNode, parent: number, atLine: boolean): string {
    if (n.type === "ParenthesisNode") return write(n.content!, parent);
    if (n.type === "ConstantNode") return inputNumber(n.value!);
    if (n.type === "SymbolNode") {
      const token = n.name!,
        forcedVariable = token.startsWith("v__"),
        forcedUnit = token.startsWith("u__");
      const name = forcedVariable || forcedUnit ? token.slice(3) : token;
      const local = localIndices.has(name);
      const b = local ? undefined : scope?.get(name);
      if (replacing && !forcedUnit && b?.value !== undefined) {
        if (isVector(b.value))
          return texVector(b.value.elements.map((element) => {
            const { n, u } = measure(element);
            return texValue(n, u, 9);
          }));
        if (isMatrix(b.value))
          return texMatrix(b.value.rows.map((row) => row.map((cell) => {
            const { n, u } = measure(cell);
            return texValue(n, u, 9);
          })));
        const v = measure(b.value);
        return "\\left(" + texValue(v.n, v.u, 9) + "\\right)";
      }
      const unit =
        forcedUnit || (!forcedVariable && !local && scope && !b &&
          (isUnitName(name) || scope.units?.names.has(name)));
      const out = unit ? texUnit(name) : mathName(name);
      if (!semantic || (!forcedUnit && !forcedVariable)) return out;
      const role = forcedUnit ? "unit" : "variable";
      return "\\htmlData{ms-role=" + role + "}{" + out + "}";
    }
    if (n.type === "ArrayNode") {
      const rows = matrixNodes(n);
      return rows
        ? texMatrix(rows.map((row) => row.map((cell) => write(cell))))
        : texVector(n.items!.map((item) => write(item)));
    }
    if (n.type === "AccessorNode") {
      const target = n.object!;
      const collection = target.type === "ParenthesisNode"
        ? "\\left(" + write(target.content!) + "\\right)"
        : write(target, 6);
      return collection + "\\left[" +
        n.index!.dimensions.map((index) => write(index)).join("\\,;\\,") + "\\right]";
    }
    const args = n.args!;
    if (n.piecewise) {
      const rows = [];
      for (let i = 0; i < args.length - 1; i += 2)
        rows.push(write(args[i + 1]) + "&" + (semantic ? "" : "\\text{se }") + write(args[i]));
      rows.push(write(args.at(-1)!) + "&\\text{senão}");
      return "\\begin{cases}" + rows.join("\\\\") + "\\end{cases}";
    }
    if (n.type === "FunctionNode" && typeof n.fn === "object") {
      const name = n.fn.name;
      const column = tableColumnId(n);
      if (column) return "\\operatorname{" + name + "}\\left(" +
        mathName(column) + "\\right)";
      if (n.iteration) {
        const iteration = iterationParts(n.iteration, args);
        const indices = iteration.indices.map(mathName);
        const inputs = iteration.inputs.map((input) => write(input));
        const body = iteration.body ? boundBody(iteration.body, iteration.indices) : undefined;
        if (n.iteration === "somatorio") {
          const bounds = !body ? "" : inputs.length === 1
            ? `_{${indices[0]}\\in ${inputs[0]}}`
            : `_{${indices[0]}=${inputs[0]};\\,\\Delta=${inputs[1]}}^{${inputs[2]}}`;
          return `\\sum${bounds}\\left(${body ?? inputs[0]}\\right)`;
        }
        return `\\operatorname{${n.iteration}}\\left\\{${[...indices, ...inputs, ...(body ? [body] : [])].join("\\,;\\,")}\\right\\}`;
      }
      if (name === "sqrt" && args.length === 1)
        return "\\sqrt{" + write(args[0]) + "}";
      const label = builtins.has(name)
        ? "\\operatorname{" + name + "}"
        : mathName(name);
      return (
        label +
        "\\left(" +
        args.map((a) => write(a)).join("\\,;\\,") +
        "\\right)"
      );
    }
    const op = n.op!;
    const rank = operatorRank(op, args.length);
    let out: string;
    if (args.length === 1) out = (op === "not" ? "\\neg " : op) + write(args[0], rank);
    else if (op === "/")
      out = "\\frac{" + write(args[0]) + "}{" + write(args[1]) + "}";
    else if (op === "^")
      out = "{" + write(args[0], rank + 1) + "}^{" + write(args[1]) + "}";
    else {
      let sign = ({
        "==": "=", "!=": "\\ne ", "<=": "\\le ", ">=": "\\ge ",
        and: "\\land ", or: "\\lor ",
      } as Record<string, string>)[op] ?? op;
      // Offer breaks only between outer additive or comparison operands. Fractions,
      // products with units, powers, function arguments and unary signs stay intact.
      const breakable =
        atLine && rank >= parent && (comparisons.has(op) || ["+", "-"].includes(op));
      let right = write(args[1], rank + 1, breakable);
      if (op === "*") {
        const quantity =
          args[1].type === "SymbolNode" && args[1].name?.startsWith("u__");
        // Juxtaposing a bracketed vector would look like an index access.
        const juxtaposed = product === "juxtaposed" &&
          !right.startsWith("\\left[") && !right.startsWith("\\begin{bmatrix}");
        sign = quantity || juxtaposed ? "\\," : "\\cdot ";
        if (juxtaposed && /^[{]*[+\-\d]/.test(right))
          right = "\\left(" + right + "\\right)";
      }
      if (n === focus?.node && focus.operator)
        sign = "\\boxed{" + (op === "*" ? "\\cdot" : sign) + "}";
      out =
        write(args[0], rank + (comparisons.has(op) ? 1 : 0), breakable) +
        (breakable ? "\u200b" : "") +
        sign +
        right;
    }
    return rank < parent ? "\\left(" + out + "\\right)" : out;
  }
  return write(root, parent, printBreaks);
}
function statementLatex(
  s: ReturnType<typeof statement>,
  n: MathNode,
  scope?: Scope,
  product?: Equation["product"],
  semantic = false,
  printBreaks = false,
) {
  const label = mathName;
  const left = s.targets ? texVector(s.targets.map(label)) + "\\coloneq " : s.name
    ? label(s.name) +
      (s.params ? "\\left(" + s.params.map(label).join(";") + "\\right)" : "") +
      (s.global ? "\\equiv " : "\\coloneq ")
    : "";
  return left + tex(n, scope, false, 0, product, semantic, printBreaks);
}
export function expressionLatex(
  source: string,
  scope?: Scope,
  semantic = true,
  unitNames?: ReadonlySet<string>,
) {
  const s = statement(source);
  return (
    statementLatex(s, tree(s.body, unitNames ?? scope?.units?.names), scope, undefined, semantic) +
    (s.evaluate ? "=" : "")
  );
}
function message(e: unknown) {
  if (
    e instanceof UnresolvedName ||
    e instanceof TracedError ||
    e instanceof InvalidBinding
  )
    return e.message;
  const m = e instanceof Error ? e.message : String(e);
  if (
    /units?|dimension|matching|type of argument|base equal|multiplyUnit/i.test(
      m,
    ) &&
    !/unidade|adimensional/i.test(m)
  )
    return "Grandezas incompatíveis nesta operação. Confira as unidades.";
  return m;
}
function recordError(result: Result, error: unknown, regionId: string) {
  result.error = message(error);
  result.diagnostic =
    error instanceof TracedError
      ? error.step
      : { regionId, message: result.error };
  if (error instanceof TracedError) error = error.unresolved;
  if (error instanceof UnresolvedName) {
    result.unresolved = {
      symbol: error.symbol,
      regionId,
      definitionId:
        error.definitionId === regionId ? undefined : error.definitionId,
    };
  }
}
export function definitionHeader(
  b: Pick<Equation, "source" | "sourceFormat">,
) {
  if (b.sourceFormat !== "latex") return statement(b.source);
  // A partial visual redefinition still shadows the previous value of that name.
  const at = /\\(?:coloneqq?|equiv)\b|::=|[≔≡]|:=/.exec(b.source);
  if (!at) return statement("");
  const left = b.source.slice(0, at.index);
  // A style group can wrap the entire formula, including the assignment.
  let open = 0;
  for (const match of left.matchAll(/\\.|[{}]/g)) {
    if (match[0] === "{") open++;
    if (match[0] === "}") open--;
  }
  return statement(
    fromLatex(left + "}".repeat(Math.max(0, open)), true) +
      (at[0] === "\\equiv" || /::=|[≔≡]/.test(at[0]) ? " ::=" : " :="),
  );
}
function equation(
  b: Equation,
  scope: Scope,
  indexBase: IndexBase,
  diagnosis?: DiagnosticStep,
): Result {
  const result: Result = {
    latex: "",
    symbols: [],
    dependencies: new Map(),
    definitionIds: new Set(),
  };
  const roots: RootReport[] = [];
  const systems: LinearSystemReport[] = [];
  let name = "";
  const origin: Pick<Binding, "id" | "scope"> = { id: b.id };
  const declaredError = diagnosis ? new TracedError(diagnosis) : undefined;
  if (b.disabled) {
    const diagnostic = { regionId: b.id, message: "Equação desativada." };
    result.disabled = true;
    result.diagnostic = diagnostic;
    try {
      const header = definitionHeader(b);
      result.name = header.name;
      if (header.global) result.scope = origin.scope = "global";
      for (const target of header.targets ?? (header.name ? [header.name] : []))
        scope.set(target, { ...origin, disabled: true, error: diagnostic.message, diagnostic });
      result.latex = b.sourceFormat === "latex" ? "" : expressionLatex(b.source, scope);
    } catch {
      // An inactive equation may contain an incomplete formula.
    }
    return result;
  }
  try {
    const s = definitionHeader(b);
    name = s.name;
    if (s.global) {
      result.scope = origin.scope = "global";
      result.name = name;
    }
    if (b.sourceFormat === "latex") {
      if (declaredError) throw declaredError;
      tree(statement(fromLatex(b.source)).body, scope.units?.names);
      throw new Error(
        "Confirme o rascunho no editor matemático para calcular.",
      );
    }
    result.name = name;
    result.evaluate = s.evaluate;
    const n = tree(s.body, scope.units?.names);
    const site: EvaluationSite = {
      regionId: b.id,
      root: n,
      ...(s.global ? { globalOrigin: { id: b.id, name } } : {}),
    };
    const definitionScope = s.params ? copyScope(scope) : scope;
    for (const p of s.params ?? []) definitionScope.set(p, { id: "" });
    result.spokenExpression = speakFormula(s, n, (symbol) =>
      !definitionScope.has(symbol) && (isUnitName(symbol) || !!scope.units?.names.has(symbol)),
    );
    result.printTerms = statementLatex(
      s,
      n,
      definitionScope,
      b.product,
      false,
      true,
    ).split("\u200b");
    result.latex = result.printTerms.join("");
    if (declaredError) throw declaredError;
    if (s.params) {
      references(n, definitionScope, s.params, result, site);
      scope.set(name, {
        ...origin,
        fn: { id: b.id, params: s.params, node: n, scope: definitionScope },
      });
    } else {
      const branches: BranchChoice[] = [];
      const value = visit(
        n,
        scope,
        result,
        { left: 6000 },
        indexBase,
        { ...site, branches, roots, systems },
      );
      const assignments = s.targets ? assignmentValues(value, s.targets) : undefined;
      // A requested display unit cannot invalidate the mathematical binding.
      result.value = value;
      result.hasValue = true;
      if (name) scope.set(name, { ...origin, value });
      if (assignments && s.targets)
        s.targets.forEach((target, i) => scope.set(target, { ...origin, value: assignments[i] }));
      const display = ({ n, u }: ReturnType<typeof measure>) =>
        quantityText(n, u, b.precision);
      if (isVector(value)) {
        const parts = value.elements.map((item) => measure(item, b.unit, scope.units));
        result.display = "[" + parts.map(display).join("; ") + "]";
        result.collectionLatex = texVector(parts.map(({ n, u }) => texValue(n, u, b.precision)));
      } else if (isMatrix(value)) {
        const parts = value.rows.map((row) => row.map((item) => measure(item, b.unit, scope.units)));
        result.matrixSize = { height: parts.length, width: parts[0].length };
        result.display = matrixLine(parts.map((row) => row.map(display)));
        result.collectionLatex = texMatrix(parts.map((row) => row.map(({ n, u }) => texValue(n, u, b.precision))));
      } else {
        const v = measure(value, b.unit, scope.units);
        result.number = v.n;
        result.unit = v.u;
        result.temperatureKind = isTemperature(value) ? value.kind : undefined;
        result.display = display(v);
      }
      if (branches.length) result.branches = branches;
      if (b.substitution && result.dependencies.size) {
        result.printSubstitution = tex(
          n,
          scope,
          true,
          0,
          b.product,
          false,
          true,
        ).split("\u200b");
        result.substitution = result.printSubstitution.join("");
      }
    }
  } catch (e) {
    recordError(result, declaredError ?? e, b.id);
    if (name && result.value === undefined)
      scope.set(name, {
        ...origin,
        error: result.error,
        diagnostic: result.diagnostic,
      });
  }
  if (roots.length) result.roots = roots;
  if (systems.length) result.systems = systems;
  return result;
}
export function declarations(regions: readonly Block[]) {
  const headers = new Map<string, Declaration>();
  for (const block of regions) {
    if (block.kind !== "equation") continue;
    try {
      const header = definitionHeader(block);
      if (header.name || header.targets) headers.set(block.id, { block, header });
    } catch {
      // Invalid headers are diagnosed by the equation itself.
    }
  }
  return headers;
}
function globalScope(headers: ReadonlyMap<string, Declaration>, indexBase: IndexBase, scope: Scope & { units: UnitRegistry }, included?: ReadonlySet<string>) {
  const units = scope.units;
  const globals = new Map<string, Declaration>();
  const results = new Map<string, Result>();
  for (const def of headers.values()) {
    const { name, global } = def.header;
    if (!global || globals.has(name)) continue;
    globals.set(name, def);
    scope.set(name, { id: def.block.id, scope: "global", pending: true });
  }
  const cycles = circularDefinitions(globals, units.names);
  for (const { block, header } of headers.values()) {
    if (!header.global || (included && !included.has(block.id))) continue;
    const name = header.name;
    const primary = globals.get(name)!.block;
    if (primary.id !== block.id) {
      results.set(
        block.id,
        equation(block, copyScope(undefined, units), indexBase, {
          regionId: block.id,
          message: `Definição global duplicada de ${name}. Vale a primeira na ordem da folha.`,
          cause: {
            regionId: primary.id,
            message: `Primeira definição global de ${name}.`,
          },
        }),
      );
    } else {
      results.set(block.id, equation(block, scope, indexBase, cycles.get(name)));
    }
  }
  return { scope, results };
}
function ordinaryPass(headers: ReadonlyMap<string, Declaration>, scope: Scope, indexBase: IndexBase) {
  const pending = new Map<string, string[]>();
  for (const { block, header } of headers.values()) {
    if (header.global) continue;
    for (const name of header.targets ?? [header.name]) {
      const queue = pending.get(name);
      if (queue) queue.push(block.id);
      else pending.set(name, [block.id]);
      if (!scope.has(name)) scope.set(name, { id: block.id, pending: true });
    }
  }
  return (block: Equation) => {
    const result = equation(block, scope, indexBase);
    const header = headers.get(block.id)?.header;
    for (const name of header ? header.targets ?? [header.name] : []) {
      const queue = pending.get(name);
      queue?.shift();
      if (header?.targets && result.error) {
        const binding = scope.get(name);
        // Only withdraw this group's pending slots. A prior binding is never modified.
        if (binding?.pending && binding.id === block.id) {
          const next = queue?.[0];
          if (next) scope.set(name, { id: next, pending: true });
          else scope.delete(name);
        }
      }
    }
    return result;
  };
}
export type CalculationDocument = Pick<Worksheet, "blocks"> & Partial<Pick<Worksheet, "indexBase" | "customUnits">>;

export function visibleGlobals(
  { blocks, indexBase = DEFAULT_INDEX_BASE, customUnits }: CalculationDocument,
  regionId: string,
  source: string,
  sourceFormat?: "latex",
) {
  const regions = ordered(blocks);
  const index = regions.findIndex((block) => block.id === regionId);
  const target = regions[index];
  if (target?.kind !== "equation") return [];
  regions[index] = { ...target, source, sourceFormat };
  const headers = declarations(regions);
  const { scope } = globalScope(headers, indexBase, tableScope(regions, resolveUnits(customUnits)));
  const current = headers.get(regionId)?.header;
  const shadowed = new Set<string>();
  const earlierGlobals = new Set<string>();
  const before = regions.slice(0, index);
  if (!current?.global && before.some((block) => headers.get(block.id)?.header.targets)) {
    const run = ordinaryPass(headers, scope, indexBase);
    for (const block of before)
      if (block.kind === "equation" && !headers.get(block.id)?.header.global) run(block);
  } else {
    for (const block of before) {
      const header = headers.get(block.id)?.header;
      if (!header) continue;
      if (header.global) earlierGlobals.add(block.id);
      else shadowed.add(header.name);
    }
  }
  const suggestions: { name: string; id: string; params?: string[] }[] = [];
  for (const [name, binding] of scope) {
    if (binding.scope !== "global" || binding.error || binding.pending || current?.params?.includes(name))
      continue;
    if (current?.global) {
      if (!earlierGlobals.has(binding.id)) continue;
    } else if (shadowed.has(name)) continue;
    suggestions.push({ name, id: binding.id, params: binding.fn?.params });
  }
  return suggestions;
}
interface PlotAxis {
  unit: string;
  reference?: Quantity;
}

function axisCoordinate(
  value: Quantity,
  axis: PlotAxis,
  label: "X" | "Y",
  units?: UnitRegistry,
  outsideRange: "error" | "gap" = "error",
) {
  if (
    axis.reference !== undefined &&
    !compatibleQuantity(axis.reference, value)
  )
    throw new Error(
      `Eixo ${label}. A grandeza tem dimensão incompatível com as demais grandezas do eixo.`,
    );
  try {
    const display = measure(value, axis.unit, units);
    if (!Number.isFinite(display.n)) {
      if (outsideRange === "gap") return display.n;
      throw new Error("O valor ultrapassa a faixa numérica.");
    }
    axis.reference ??= value;
    axis.unit = display.u;
    return display.n;
  } catch (error) {
    throw new Error(`Eixo ${label}. ${message(error)}`);
  }
}

function evaluatePlotSeries(
  series: PlotSeries,
  regionId: string,
  scope: Scope,
  indexBase: IndexBase,
  result: Result,
  xAxis: PlotAxis,
  yAxis: PlotAxis,
): Curve {
  const budget = { left: 125000 };
  const evaluate = (
    root: MathNode,
    bindings: Scope,
    branches?: BranchChoice[],
  ) =>
    visit(root, bindings, result, budget, indexBase, {
      regionId,
      root,
      branches,
    });
  const parse = (expression: string) => tree(expression, scope.units?.names);
  const convertX = (value: Quantity) =>
    axisCoordinate(value, xAxis, "X", scope.units);
  const convertY = (value: Quantity) =>
    axisCoordinate(value, yAxis, "Y", scope.units);
  if (series.source !== "function") {
    const columns = series.source === "columns";
    const vector = (value: Value, label: string) => {
      const elements = columnElements(value);
      if (!elements?.length)
        throw new Error(
          `Informe ${label} como vetor ou matriz de uma coluna com pelo menos um valor.`,
        );
      return elements;
    };
    if (columns && (!series.xColumn || !series.yColumn))
      throw new Error("Selecione uma coluna para cada eixo.");
    const ys = vector(
      columns
        ? readColumn(series.yColumn, scope, result)
        : evaluate(parse(series.y), scope),
      "as ordenadas",
    );
    const xs = columns
      ? vector(readColumn(series.xColumn, scope, result), "as abscissas")
      : series.x.trim()
        ? vector(evaluate(parse(series.x), scope), "as abscissas")
        : ys.map((_, i) => i + indexBase);
    if (xs.length !== ys.length)
      throw new Error(
        `Os vetores precisam ter o mesmo comprimento. Eixo X com ${xs.length} valores e eixo Y com ${ys.length}.`,
      );
    const points = xs.map((x, i) => [convertX(x), convertY(ys[i])] as const);
    const horizontal = points.map(([x]) => x);
    return {
      points,
      domain: [Math.min(...horizontal), Math.max(...horizontal)],
      pairs: points.length,
      evaluations: 0,
      limited: false,
      xUnit: unitText(xAxis.unit),
      yUnit: unitText(yAxis.unit),
    };
  }

  const variable = canonicalNames(series.variable);
  if (!identifier.test(variable) || reservedName(variable))
    throw new Error("Informe a variável do eixo horizontal.");
  const start = convertX(scalar(evaluate(parse(series.start), scope)));
  const end = convertX(scalar(evaluate(parse(series.end), scope)));
  if (end <= start)
    throw new Error("O fim do domínio precisa ser maior que o início.");
  const n = parse(series.expression);
  references(n, scope, [variable], result, { regionId, root: n });
  const local = copyScope(scope);
  const xTemperature = thermalUnit(thermalNotation(xAxis.unit));
  const xScale =
    xAxis.unit && !xTemperature
      ? unitScale(xAxis.unit, scope.units?.lookup)
      : 1;
  let cause: unknown;
  const sampled = adaptiveSamples(
    start,
    end,
    (x) => {
      let v: Quantity;
      const branches: BranchChoice[] = [];
      try {
        local.set(variable, {
          id: "",
          value: xTemperature
            ? temperatureAt(x, xTemperature)
            : finite(math.multiply(x, xScale)),
        });
        v = scalar(evaluate(n, local, branches));
      } catch (e) {
        cause ??= e;
        return;
      }
      // A non-finite ordinate is a gap in the sampled curve, not a unit mismatch.
      const y = axisCoordinate(v, yAxis, "Y", scope.units, "gap");
      return { y, branches: branches.length ? branches : null };
    },
    () => budget.left > 0,
  );
  const points = sampled.points.map((point) =>
    point?.value ? ([point.x, point.value.y] as const) : null,
  );
  const pairs = points.filter(Boolean).length;
  if (!pairs) throw cause ?? new Error("Nenhum valor real no domínio.");
  const branches = sampled.points.map(
    (point) => point?.value?.branches ?? null,
  );
  return {
    domain: [start, end],
    points,
    pairs,
    ...(branches.some(Boolean) ? { branches } : {}),
    xUnit: unitText(xAxis.unit),
    yUnit: unitText(yAxis.unit),
    evaluations: sampled.evaluations,
    limited: sampled.limited,
  };
}

function graph(b: Plot, scope: Scope, indexBase: IndexBase): Result {
  const result: Result = {
    latex: "",
    symbols: [],
    dependencies: new Map(),
    definitionIds: new Set(),
  };
  let xAxis: PlotAxis = { unit: b.xUnit };
  let yAxis: PlotAxis = { unit: b.yUnit };
  let firstError: unknown;
  const evaluated: EvaluatedSeries[] = plotSeries(b).map((configuration) => {
    if (!configuration.visible) return { configuration };
    // A failed series must not establish either shared axis.
    const nextX = { ...xAxis },
      nextY = { ...yAxis };
    try {
      const curve = evaluatePlotSeries(
        configuration,
        b.id,
        scope,
        indexBase,
        result,
        nextX,
        nextY,
      );
      xAxis = nextX;
      yAxis = nextY;
      return { configuration, curve };
    } catch (error) {
      firstError ??= error;
      return { configuration, error: message(error) };
    }
  });
  if (b.series) result.plotSeries = evaluated;
  const curves = evaluated.flatMap(({ curve }) => (curve ? [curve] : []));
  if (curves.length) {
    result.plot = {
      ...curves[0],
      domain: [
        Math.min(...curves.map(({ domain }) => domain[0])),
        Math.max(...curves.map(({ domain }) => domain[1])),
      ],
    };
  } else if (firstError !== undefined) recordError(result, firstError, b.id);
  return result;
}
function verification(
  block: Verification,
  scope: Scope,
  indexBase: IndexBase,
  results: ReadonlyMap<string, Result>,
  byId: ReadonlyMap<string, Block>,
): Result {
  const report: VerificationReport = {
    status: "indeterminate",
    left: { origins: [] },
    right: { origins: [] },
  };
  const result: Result = {
    latex: "",
    symbols: [],
    dependencies: new Map(),
    definitionIds: new Set(),
    verification: report,
  };
  function readOperand(side: VerificationSide): Quantity | undefined {
    const operand = block[side];
    const row = report[side];
    const refs: DefinitionReferences = { symbols: [], dependencies: new Map(), definitionIds: new Set() };
    try {
      let value: Value;
      if (operand.mode === "expression") {
        if (!operand.expression.trim()) throw new Error("Informe uma expressão.");
        const root = tree(operand.expression, scope.units?.names);
        value = visit(root, scope, refs, { left: 6000 }, indexBase, { root, regionId: block.id });
      } else {
        const origin = byId.get(operand.target);
        if (origin?.kind !== "equation")
          throw new Error(operand.target || operand.missingTarget
            ? "Equação de origem ausente. Escolha outro resultado."
            : "Escolha uma equação de origem.");
        recordDefinition(refs, origin.id, origin.id);
        const prior = results.get(origin.id);
        if (!prior) throw new Error("A equação de origem precisa estar antes da verificação.");
        if (prior.error || prior.disabled)
          throw new InvalidBinding(prior.disabled ? "A equação de origem está desativada." : "A equação de origem contém erro.", prior.diagnostic);
        if (prior.value === undefined) throw new Error("A equação de origem não tem um resultado.");
        value = prior.value;
      }
      const quantity = scalar(value, "Use um valor escalar ou selecione um elemento da coleção.");
      row.quantity = measure(quantity, "", scope.units);
      return quantity;
    } catch (error) {
      row.error = message(error);
      if (!result.error) {
        recordError(result, error, block.id);
        result.error = verificationSymbols[side] + " — " + row.error;
        result.diagnostic = {
          ...result.diagnostic!,
          message: result.error,
          ...(error instanceof InvalidBinding && error.causeStep ? { cause: error.causeStep } : {}),
        };
      }
    } finally {
      refs.symbols.forEach((symbol) => recordSymbol(result, symbol));
      refs.dependencies.forEach((id, name) => recordDefinition(result, name, id));
      for (const id of refs.definitionIds) {
        result.definitionIds.add(id);
        const source = byId.get(id);
        if (!source) continue;
        row.origins.push({
          id,
          label: source.label,
          ...(source.kind === "equation" ? { source: source.source } : {}),
          ...(source.scratch ? { scratch: true } : {}),
        });
      }
    }
  }
  const left = readOperand("left");
  const right = readOperand("right");
  if (left === undefined || right === undefined) return result;
  try {
    if (!compatibleQuantity(left, right))
      throw new Error("Unidades incompatíveis na verificação. Confira as dimensões dos dois valores.");
    // Use kelvin for both absolute readings, so the displayed quantities use
    // the same origin as the quotient (zero in Celsius is not zero kelvin).
    const unit = isTemperature(right) && right.kind === "absolute" ? "K" : report.right.quantity!.u;
    const shownLeft = measure(left, unit, scope.units);
    const shownRight = measure(right, unit, scope.units);
    if (!Number.isFinite(shownLeft.n) || !Number.isFinite(shownRight.n))
      throw new Error("Os valores excedem a faixa numérica na unidade da comparação.");
    report.left.quantity = shownLeft;
    report.right.quantity = shownRight;
    const denominator = baseCoordinate(right);
    if (denominator === 0)
      throw new Error("Relação S/R indefinida. O valor de R é zero.");
    const ratio = baseCoordinate(left) / denominator;
    if (!Number.isFinite(ratio))
      throw new Error("Relação S/R indefinida. O quociente excede a faixa numérica.");
    report.status = compare(block.operator, left, right) ? "pass" : "fail";
    report.ratio = ratio;
  } catch (error) {
    recordError(result, error, block.id);
    report.error = result.error;
  }
  return result;
}

function tableResult(id: string, error?: string, table?: TableData): Result {
  return {
    latex: "",
    symbols: [],
    dependencies: new Map(),
    definitionIds: new Set(),
    ...(error ? { error, diagnostic: { regionId: id, message: error } } : {}),
    ...(table ? { table } : {}),
  };
}

export function tableColumnValues(
  unitText: string,
  cells: readonly string[],
  units: UnitRegistry,
) {
  let row: number | undefined;
  try {
    const requested = unitText.trim();
    const unit = thermalUnit(thermalNotation(requested));
    const scale = requested && !unit ? unitScale(requested, units.lookup) : 1;
    const values = cells.map((cell, index) => {
      row = index;
      const problem = cellIssue(cell);
      if (problem) throw new Error(problem);
      const number = tableNumber(cell)!;
      const value = unit ? temperatureAt(number, unit) : finite(math.multiply(number, scale));
      if (number !== 0 && unit?.kind !== "absolute" && baseCoordinate(value) === 0)
        throw new Error("O valor é menor que a faixa numérica para esta unidade.");
      return value;
    });
    return { values } as const;
  } catch (cause) {
    return { issue: { row, message: message(cause) } } as const;
  }
}

function tableScope(regions: readonly Block[], units: UnitRegistry, results?: Map<string, Result>, included?: ReadonlySet<string>) {
  const scope = Object.assign(new Map<string, Binding>(), { units });
  for (const table of regions) {
    if (table.kind !== "table" || table.mode !== "input") continue;
    let firstError: string | undefined;
    table.columns.forEach((column, j) => {
      if (included && !included.has(table.id)) {
        // An omitted table still owns its column identifiers in this snapshot.
        scope.delete(TABLE_FUNCTION + ":" + column.id);
        return;
      }
      const parsed = tableColumnValues(column.unit, table.rows.map((row) => row[j]), units);
      let binding: Binding;
      if (parsed.issue) {
        const { row, message } = parsed.issue;
        const location = row === undefined
          ? "Coluna " + (j + 1)
          : cellAddress({ row, column: j });
        const error = location + (column.title ? " (" + column.title + ")" : "") + ". " + message;
        firstError ??= error;
        binding = { id: table.id, error, diagnostic: { regionId: table.id, message: error } };
      } else binding = { id: table.id, value: vector(parsed.values) };
      scope.set(TABLE_FUNCTION + ":" + column.id, binding);
    });
    if (!included || included.has(table.id)) results?.set(table.id, tableResult(table.id, firstError));
  }
  return scope;
}

function linkedTable(table: DataTable, results: Map<string, Result>, units: UnitRegistry, source?: Equation) {
  const origin = source && results.get(source.id);
  const value = origin?.value;
  if (!source || value === undefined || origin?.error) {
    const report = tableResult(table.id, origin?.disabled ? "A equação vinculada está desativada." : origin?.error
      ? "A equação vinculada contém erro."
      : "Escolha uma equação calculada para preencher a tabela.");
    if (report.diagnostic && origin?.diagnostic) report.diagnostic.cause = origin.diagnostic;
    if (source) report.definitionIds.add(source.id);
    return report;
  }
  // Result columns retain a consistent unit even when the source mixes scales.
  const values = isMatrix(value) ? value.rows
    : isVector(value) ? value.elements.map((item) => [item])
    : [[value]];
  try {
    const columns = values[0].map((item, j) => ({
      id: "resultado" + (j + 1),
      title: values[0].length === 1 ? "Valor" : "Coluna " + (j + 1),
      unit: measure(item, source.unit, units).u,
    }));
    const rows = values.map((row) => row.map((item, j) =>
      String(measure(item, columns[j].unit, units).n).replace(".", ","),
    ));
    const report = tableResult(table.id, undefined, { columns, rows });
    report.definitionIds.add(source.id);
    return report;
  } catch (cause) {
    const report = tableResult(table.id, message(cause));
    report.definitionIds.add(source.id);
    return report;
  }
}

export function calculate({
  blocks,
  indexBase = DEFAULT_INDEX_BASE,
  customUnits,
}: CalculationDocument, included?: ReadonlySet<string>) {
  const results = new Map<string, Result>();
  const regions = ordered(blocks);
  const byId = new Map(regions.map((block) => [block.id, block]));
  const headers = declarations(regions);
  const units = resolveUnits(customUnits);
  const { scope, results: globalResults } = globalScope(
    headers, indexBase, tableScope(regions, units, results, included), included,
  );
  const run = ordinaryPass(headers, scope, indexBase);
  for (const b of regions) {
    if (included && !included.has(b.id)) continue;
    if (b.kind === "equation")
      results.set(b.id, globalResults.get(b.id) ?? run(b));
    if (b.kind === "plot") results.set(b.id, graph(b, scope, indexBase));
    if (b.kind === "verification")
      results.set(b.id, verification(b, scope, indexBase, results, byId));
  }
  // Linked results may precede their source on the sheet.
  const equations = new Map(regions.filter((b) => b.kind === "equation").map((b) => [b.id, b]));
  for (const b of regions) {
    if (included && !included.has(b.id)) continue;
    if (b.kind === "table" && b.mode === "result")
      results.set(b.id, linkedTable(b, results, units, equations.get(b.target)));
    if (b.kind !== "summary") continue;
    const origin = results.get(b.target);
    const cause = origin?.diagnostic;
    if (cause) {
      const error = origin.disabled ? "A equação vinculada está desativada." : "O resultado vinculado contém erro.";
      results.set(b.id, {
        latex: "",
        symbols: [],
        dependencies: new Map(),
        definitionIds: new Set([b.target]),
        error,
        diagnostic: {
          regionId: b.id,
          message: error,
          cause,
        },
      });
    }
  }
  return results;
}
