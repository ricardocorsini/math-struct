import { readFileSync, readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { calculate } from "../src/core/engine";
import { deserialize, serialize } from "../src/core/file";
import { DEFAULT_NUMBER_FORMAT } from "../src/core/numberFormat";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ajv = new Ajv2020({ strict: true, strictTuples: false });
const schema = JSON.parse(read("../schemas/mathstruct.schema.json"));
const validate = ajv.compile(schema);
const legacy = "./fixtures/v1-duas-paginas.mathstruct";
const current = "../examples/formato/referencia-v2.mathstruct";
const examples = readdirSync(new URL("../examples/", import.meta.url), { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".mathstruct"))
  .map((path) => "../examples/" + path.replaceAll("\\", "/"))
  .sort();

function expectConforming(data: unknown) {
  const valid = validate(data);
  expect(valid, ajv.errorsText(validate.errors)).toBe(true);
}

describe("esquema público do arquivo MathStruct", () => {
  it.each([legacy, ...examples])("valida o arquivo e a gravação atual de %s", (path) => {
    const input = read(path);
    expectConforming(JSON.parse(input));
    const doc = deserialize(input);
    const saved = serialize(doc);
    expectConforming(JSON.parse(saved));
    expect(deserialize(saved)).toEqual(doc);
  });

  it("conserva as referências, grandezas, tipos matemáticos e rascunhos", () => {
    const doc = deserialize(read(current));
    const results = calculate(doc);
    expect(results.get("carga")).toMatchObject({ number: 12, unit: "kN" });
    expect(results.get("vetor")?.display).toBe("[12 kN; 18 kN]");
    expect(results.get("matriz")?.matrixSize).toEqual({ height: 2, width: 2 });
    expect(results.get("soma")).toMatchObject({ number: 32, unit: "kN" });
    expect(results.get("soma")?.definitionIds).toEqual(new Set(["vetor", "medicoes"]));
    expect(results.get("xy")?.plotSeries?.[1].curve?.points).toEqual([
      [0, 0], [200, 20], [400, 40],
    ]);
    expect(doc.blocks.find((b) => b.id === "valor-vinculado")).toMatchObject({ target: "soma" });
    expect(doc.blocks.find((b) => b.id === "distante")).toMatchObject({ x: 2450.25, y: 3270.75, w: 1050 });

    const raw = JSON.parse(serialize(doc));
    for (const [id, source] of [
      ["rascunho-linear", "P := (2 +"],
      ["rascunho-visual", "\\frac{1}{\\placeholder{}}"],
    ]) {
      const saved = raw.blocks.find((b: { id: string }) => b.id === id);
      expect(saved).toMatchObject({ source, scratch: true });
      expect(saved.syntax).toBeUndefined();
      expect(results.get(id)?.error).toBeTruthy();
    }
    expect(raw.blocks.find((b: { id: string }) => b.id === "rascunho-visual").sourceFormat).toBe("latex");
  });

  it("trata a árvore como informativa e a fonte como editável", () => {
    const raw = JSON.parse(read(current));
    const equation = raw.blocks.find((b: { id: string }) => b.id === "carga");
    equation.source = "carga := 8 uFrc";
    expectConforming(raw);
    const doc = deserialize(JSON.stringify(raw));
    expect(calculate(doc).get("soma")?.number).toBe(36);
    const saved = JSON.parse(serialize(doc)).blocks.find((b: { id: string }) => b.id === "carga");
    expect(saved.syntax.expression.args[0]).toEqual({ n: 8 });
  });

  it("valida preferências numéricas da memória e da equação", () => {
    const raw = JSON.parse(read(current));
    raw.numberFormat = { ...DEFAULT_NUMBER_FORMAT, notation: "decimal", digits: 0 };
    const equation = raw.blocks.find((b: { id: string }) => b.id === "carga");
    equation.numberFormat = { ...DEFAULT_NUMBER_FORMAT, notation: "fraction", maxDenominator: 32 };
    const saved = serialize(deserialize(JSON.stringify(raw)));
    expectConforming(JSON.parse(saved));
    expect(deserialize(saved).blocks.find((block) => block.id === "carga")).toMatchObject({
      numberFormat: equation.numberFormat,
    });
    equation.numberFormat.digits = 0;
    expect(validate(raw)).toBe(false);
    expect(() => deserialize(JSON.stringify(raw))).toThrow();
  });

  it.each([
    ["versão futura", (d: Record<string, unknown>) => { d.version = 3; }],
    ["ausência de impressão", (d: Record<string, unknown>) => { delete d.print; }],
    ["região sem origem de vínculo", (d: Record<string, unknown>) => {
      d.blocks = [{ id: "link", kind: "summary", label: "", x: 0, y: 0, w: 120 }];
    }],
    ["número infinito", (d: Record<string, unknown>) => {
      d.blocks = [{ id: "text", kind: "text", label: "", x: Infinity, y: 0, w: 120, style: "body", text: "" }];
    }],
    ["primeira quebra diferente de zero", (d: Record<string, unknown>) => {
      d.print = { paper: "A4", orientation: "portrait", breaks: [{ id: "p", name: "P", startY: 1 }] };
    }],
  ] as const)("rejeita %s", (_name, mutate) => {
    const raw = JSON.parse(read(current));
    mutate(raw);
    expect(validate(raw)).toBe(false);
  });
});
