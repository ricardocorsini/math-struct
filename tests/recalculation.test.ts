import { describe, expect, it } from "vitest";
import { calculationClosure, changedCalculations, planCalculation } from "../src/core/calculationPlan";
import { calculate } from "../src/core/engine";
import { deserialize, serialize } from "../src/core/file";
import { blank, createBlock, type Equation } from "../src/core/model";

const eq = (id: string, source: string, y: number, options: Partial<Equation> = {}): Equation => ({
  ...createBlock("equation", 0, y), kind: "equation", unit: "", precision: 4, substitution: false,
  id, source, ...options,
});

describe("recálculo da memória", () => {
  it("inclui antecedentes transitivos, globais, rascunhos e ligações, e omite regiões independentes", () => {
    const source = eq("a", "a := 2", 0, { scratch: true });
    const blocks = [
      eq("global", "g ::= 4", 80), source,
      eq("function", "f(x) := a*x + g", 40), eq("shadow", "a := 99", 60),
      eq("b", "b := f(3)", 100), eq("other", "sin(1)", 120),
      { ...createBlock("summary", 0, 20), kind: "summary" as const, id: "summary", target: "b" },
    ];
    const doc = { ...blank(), blocks };
    const plan = planCalculation(doc);
    const included = calculationClosure(plan, ["summary"]);
    expect(included).toEqual(new Set(["summary", "b", "function", "global", "a"]));
    const partial = calculate(doc, included);
    expect(partial).toEqual(new Map([...calculate(doc)].filter(([id]) => included.has(id))));
    expect(partial.get("b")?.number).toBe(10);
    const edited = planCalculation({ ...doc, blocks: blocks.map((block) =>
      block === source ? { ...source, source: "a := 3" } : block,
    ) });
    expect(changedCalculations(plan, edited)).toEqual(new Set(["a", "function", "b", "summary"]));
    const moved = planCalculation({ ...doc, blocks: blocks.map((block) =>
      block.id === "shadow" ? { ...block, y: 30 } : block,
    ) });
    expect(changedCalculations(plan, moved)).toEqual(new Set(["function", "b", "summary"]));
  });

  it("conserva o escopo e o diagnóstico quando uma definição falha ou está depois do uso", () => {
    const blocks = [
      eq("definition", "a := 2", 0),
      eq("group", "[a; b] := [1; desconhecida]", 20),
      eq("check", "2*a + c =", 40),
      eq("future", "c := 1", 60),
      eq("result", "2*a =", 80),
    ];
    const doc = { ...blank(), blocks };
    const included = calculationClosure(planCalculation(doc), ["check", "result"]);
    expect(included).toEqual(new Set(["check", "result", "group", "definition"]));
    const partial = calculate(doc, included);
    const whole = calculate(doc);
    expect(partial.get("check")).toEqual(whole.get("check"));
    expect(partial.get("check")?.unresolved?.definitionId).toBe("future");
    expect(partial.get("result")?.number).toBe(4);
  });

  it("retém o estado desativado e rastreia a causa em variáveis, funções, tabelas e vínculos", () => {
    const doc = { ...blank(), calculationMode: "manual" as const, blocks: [
      eq("previous", "a := 1", 0),
      eq("a", "a := 3", 20, { disabled: true }),
      eq("fn", "f(x) ::= x + 1", 40, { disabled: true }),
      eq("result", "2*a =", 60), eq("call", "f(2) =", 80),
      { ...createBlock("summary", 0, 100), id: "link", kind: "summary" as const, target: "a" },
      { ...createBlock("table", 0, 120), id: "table", kind: "table" as const, mode: "result" as const, target: "a",
        columns: [{ id: "colValor", title: "Valor", unit: "" }], rows: [[""]] },
    ] };
    const reopened = deserialize(serialize(doc));
    expect(reopened.calculationMode).toBe("manual");
    expect(reopened.blocks[1]).toMatchObject({ disabled: true });
    const results = calculate(reopened);
    expect(results.get("a")).toMatchObject({ disabled: true });
    expect(results.get("a")?.value).toBeUndefined();
    expect(results.get("a")?.error).toBeUndefined();
    for (const [dependent, ancestor] of [["result", "a"], ["call", "fn"], ["table", "a"], ["link", "a"]]) {
      expect(results.get(dependent)?.error).toMatch(/desativada/);
      expect(results.get(dependent)?.diagnostic?.cause?.regionId).toBe(ancestor);
    }
    expect(calculate({ blocks: [eq("a", "a := 3", 20, { scratch: true }), doc.blocks[3]] }).get("result")?.number).toBe(6);
  });
});
