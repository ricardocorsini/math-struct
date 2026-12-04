export const NUMBER_NOTATIONS = ["auto", "decimal", "significant", "scientific", "engineering", "fraction"] as const;
export const MAX_FORMAT_DIGITS = 12;
export const MAX_DENOMINATOR = 10000;

export interface NumberFormat {
  notation: typeof NUMBER_NOTATIONS[number];
  digits: number;
  maxDenominator: number;
  trailingZeros: boolean;
  decimalSeparator: "comma" | "point";
  zeroThreshold: number;
  mixedFractions: boolean;
}

export const DEFAULT_NUMBER_FORMAT: Readonly<NumberFormat> = {
  notation: "auto",
  digits: 4,
  maxDenominator: 100,
  trailingZeros: false,
  decimalSeparator: "comma",
  zeroThreshold: 0,
  mixedFractions: false,
};

interface FormattedNumber {
  text: string;
  latex: string;
}

// Compare the last convergent with the best intermediate convergent below the limit.
function boundedFraction(value: number, limit: number): [number, number] {
  let p0 = 0, q0 = 1, p1 = 1, q1 = 0;
  let rest = value;
  for (;;) {
    const a = Math.floor(rest);
    if (q0 + a * q1 > limit) break;
    [p0, p1] = [p1, p0 + a * p1];
    [q0, q1] = [q1, q0 + a * q1];
    const remainder = rest - a;
    if (remainder === 0) return [p1, q1];
    rest = 1 / remainder;
  }
  const k = Math.floor((limit - q0) / q1);
  const p = p0 + k * p1, q = q0 + k * q1;
  return Math.abs(p1 / q1 - value) <= Math.abs(p / q - value) ? [p1, q1] : [p, q];
}

function fraction(value: number, format: Readonly<NumberFormat>): FormattedNumber {
  const magnitude = Math.abs(value);
  const integer = Math.floor(magnitude);
  const [p, q] = boundedFraction(magnitude - integer, format.maxDenominator);
  const numerator = BigInt(integer) * BigInt(q) + BigInt(p);
  const whole = numerator / BigInt(q);
  const sign = value < 0 && numerator !== 0n ? "-" : "";
  const approximate = integer + p / q !== magnitude;
  let text: string, latex: string;
  if (q === 1) {
    text = latex = String(whole);
  } else if (format.mixedFractions && whole !== 0n) {
    const remainder = numerator % BigInt(q);
    text = `${whole} ${remainder}/${q}`;
    latex = `${whole}\\,\\frac{${remainder}}{${q}}`;
  } else {
    text = `${numerator}/${q}`;
    latex = `\\frac{${numerator}}{${q}}`;
  }
  return {
    text: (approximate ? "≈ " : "") + sign + text,
    latex: (approximate ? "\\approx " : "") + sign + latex,
  };
}

const superscripts: Record<string, string> = Object.fromEntries(
  [..."0123456789-+"].map((character, index) => [character, "⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺"[index]]),
);

export function resultNumberFormatter(format: Readonly<NumberFormat>) {
  const locale = format.decimalSeparator === "comma" ? "pt-BR" : "en-US";
  const digits = format.notation === "decimal" ? {
    maximumFractionDigits: format.digits,
    minimumFractionDigits: format.trailingZeros ? format.digits : 0,
  } : {
    maximumSignificantDigits: Math.max(1, format.digits),
    minimumSignificantDigits: format.trailingZeros ? Math.max(1, format.digits) : 1,
  };
  let standard: Intl.NumberFormat | undefined;
  let exponential: Intl.NumberFormat | undefined;
  return (raw: number): FormattedNumber => {
    const value = Math.abs(raw) < format.zeroThreshold ? 0 : raw;
    if (format.notation === "fraction" && Number.isFinite(value)) return fraction(value, format);
    const magnitude = Math.abs(value);
    const useExponent = magnitude !== 0 && (
      format.notation === "engineering" || format.notation === "scientific" ||
      (format.notation === "auto" && (magnitude < 0.0001 || magnitude >= 1e8))
    );
    const formatter = useExponent
      ? exponential ??= new Intl.NumberFormat(locale, {
        ...digits, useGrouping: false,
        notation: format.notation === "engineering" ? "engineering" : "scientific",
      })
      : standard ??= new Intl.NumberFormat(locale, { ...digits, useGrouping: false });
    const [mantissa, exponent] = formatter.format(magnitude).split("E");
    const sign = value < 0 && (mantissa === "∞" || /[1-9]/.test(mantissa)) ? "-" : "";
    const text = sign + mantissa;
    // MathLive's MathML conversion normalizes a decimal {,} to a point.
    const latex = text.replace(",", "\\text{,}");
    if (exponent === undefined) return { text, latex };
    return {
      text: `${text} × 10${[...exponent].map((character) => superscripts[character]).join("")}`,
      latex: `${latex}\\times 10^{${exponent}}`,
    };
  };
}
