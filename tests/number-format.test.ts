import { describe, expect, it } from "vitest";
import { calculate } from "../src/core/engine";
import { deserialize, serialize } from "../src/core/file";
import { blank, createBlock, type Equation } from "../src/core/model";
import { DEFAULT_NUMBER_FORMAT, resultNumberFormatter, type NumberFormat } from "../src/core/numberFormat";

const format = (options: Partial<NumberFormat>) => ({ ...DEFAULT_NUMBER_FORMAT, ...options });
const show = (number: number, options: Partial<NumberFormat>) => resultNumberFormatter(format(options))(number);
function equation(id: string, source: string, y: number, unit = ""): Equation {
  return { ...createBlock("equation", 20, y), kind: "equation", id, source, unit, precision: 8, substitution: false };
}

describe("formato numérico dos resultados", () => {
  it("arredonda nas notações escolhidas, com zeros finais e separador local", () => {
    expect(show(1 / 3, { notation: "decimal", digits: 2 }).text).toBe("0,33");
    expect(show(-1.2, { notation: "decimal", digits: 3, trailingZeros: true, decimalSeparator: "point" }).text).toBe("-1.200");
    expect(show(0.001, { notation: "significant", digits: 3, trailingZeros: true }).text).toBe("0,00100");
    expect(show(1 / 3, { notation: "scientific", digits: 3 })).toEqual({
      text: "3,33 × 10⁻¹", latex: "3\\text{,}33\\times 10^{-1}",
    });
    expect(show(-12500, { notation: "engineering", digits: 3 }).text).toBe("-12,5 × 10³");
    expect(show(999.99, { notation: "engineering", digits: 3 }).text).toBe("1 × 10³");
    expect(show(Number.MIN_VALUE, { notation: "engineering", digits: 3 }).text).toMatch(/× 10⁻³²⁴$/);
  });

  it("trata o limiar, números negativos e zero sem sinal negativo", () => {
    expect(show(-0.001, { notation: "decimal", digits: 2 }).text).toBe("0");
    expect(show(-0, { notation: "engineering" }).text).toBe("0");
    expect(show(-0.01, { notation: "scientific", zeroThreshold: 0.01 }).text).toBe("-1 × 10⁻²");
    expect(show(-0.009, { notation: "scientific", zeroThreshold: 0.01 }).text).toBe("0");
  });

  it("limita o denominador e identifica aproximações, inclusive em frações mistas negativas", () => {
    expect(show(1 / 3, { notation: "fraction" }).text).toBe("1/3");
    expect(show(-7 / 3, { notation: "fraction", mixedFractions: true })).toEqual({
      text: "-2 1/3", latex: "-2\\,\\frac{1}{3}",
    });
    expect(show(-Math.PI, { notation: "fraction", maxDenominator: 8, mixedFractions: true })).toEqual({
      text: "≈ -3 1/7", latex: "\\approx -3\\,\\frac{1}{7}",
    });
    expect(show(Math.PI, { notation: "fraction", maxDenominator: 100 }).text).toBe("≈ 311/99");
    expect(show(0.01, { notation: "fraction", maxDenominator: 8 }).text).toBe("≈ 0");
    expect(show(0, { notation: "fraction" }).text).toBe("0");
  });

  it("preserva o cálculo e a cópia integral enquanto alterna a apresentação", () => {
    const third = equation("third", "t ::= 1/3", 20);
    const check = equation("check", "3*t =", 80);
    const force = equation("force", "F := 12.5 kN", 140, "N");
    const doc = { ...blank(), blocks: [third, check, force] };
    for (const [notation, digits, display] of [
      ["decimal", 2, "0,33"], ["scientific", 3, "3,33 × 10⁻¹"], ["fraction", 3, "1/3"],
    ] as const) {
      const result = calculate({ ...doc, numberFormat: format({ notation, digits }) });
      expect(result.get("third")).toMatchObject({ display, number: 1 / 3, fullPrecision: "0.3333333333333333" });
      expect(Math.abs(result.get("check")!.number! - 1)).toBeLessThanOrEqual(1e-12);
      const replay = equation("replay", `3*(${result.get("third")!.fullPrecision}) =`, 200);
      expect(Math.abs(calculate({ blocks: [replay] }).get("replay")!.number! - 1)).toBeLessThanOrEqual(1e-12);
    }
    const numberFormat = format({ notation: "engineering", digits: 3 });
    const hiddenForce = { ...force, numberFormat: format({ notation: "decimal", zeroThreshold: 15000 }) };
    const reopened = deserialize(serialize({ ...doc, blocks: [third, check, hiddenForce], numberFormat }));
    expect(reopened.numberFormat).toEqual(numberFormat);
    expect(reopened.blocks[2]).toMatchObject({ numberFormat: hiddenForce.numberFormat });
    expect(calculate(reopened).get("force")).toMatchObject({ display: "0 N", number: 12500, fullPrecision: "12500 N" });
    expect(calculate({ ...doc, numberFormat }).get("force")).toMatchObject({
      display: "12,5 × 10³ N", number: 12500, fullPrecision: "12500 N",
      numberLatex: "12\\text{,}5\\times 10^{3}\\,\\mathrm{N}",
    });
    expect(calculate(doc).get("third")?.display).toBe("0,33333333");
  });
});
