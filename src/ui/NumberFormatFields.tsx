import { useState } from "react";
import {
  DEFAULT_NUMBER_FORMAT, MAX_DENOMINATOR, MAX_FORMAT_DIGITS, type NumberFormat,
} from "../core/numberFormat";

const notations: Record<NumberFormat["notation"], string> = {
  auto: "Automática",
  decimal: "Casas decimais",
  significant: "Algarismos significativos",
  scientific: "Científica",
  engineering: "Engenharia",
  fraction: "Fração",
};

function NumberField({ label, value, min, max, integer, onChange }: {
  label: string;
  value: number;
  min: number;
  max?: number;
  integer?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field">
      {label}
      <input
        key={value}
        type="number"
        min={min}
        max={max}
        step={integer ? 1 : "any"}
        defaultValue={value}
        onBlur={({ currentTarget: input }) => {
          if (!input.value || !input.validity.valid) input.value = String(value);
          else if (input.valueAsNumber !== value) onChange(input.valueAsNumber);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

export function NumberFormatFields({ value, onChange }: {
  value: NumberFormat;
  onChange: (value: NumberFormat) => void;
}) {
  const decimal = value.notation === "decimal";
  const fraction = value.notation === "fraction";
  const minDigits = decimal ? 0 : 1;
  return (
    <>
      <label className="field">
        Notação
        <select value={value.notation} onChange={(event) => {
          const notation = event.target.value as NumberFormat["notation"];
          onChange({ ...value, notation, digits: Math.max(value.digits, notation === "decimal" ? 0 : 1) });
        }}>
          {Object.entries(notations).map(([notation, label]) => <option key={notation} value={notation}>{label}</option>)}
        </select>
      </label>
      {fraction ? (
        <>
          <NumberField label="Denominador máximo" value={value.maxDenominator} min={1} max={MAX_DENOMINATOR}
            integer onChange={(maxDenominator) => onChange({ ...value, maxDenominator })} />
          <label className="switch">
            <input type="checkbox" checked={value.mixedFractions}
              onChange={(event) => onChange({ ...value, mixedFractions: event.target.checked })} />
            Frações mistas
          </label>
        </>
      ) : (
        <>
          <label className="field">
            {decimal ? "Casas decimais" : "Algarismos significativos"}
            <select value={value.digits} onChange={(event) => onChange({ ...value, digits: Number(event.target.value) })}>
              {Array.from({ length: MAX_FORMAT_DIGITS - minDigits + 1 }, (_, index) => {
                const digits = index + minDigits;
                return <option key={digits} value={digits}>{digits}</option>;
              })}
            </select>
          </label>
          <label className="field">
            Separador decimal
            <select value={value.decimalSeparator} onChange={(event) =>
              onChange({ ...value, decimalSeparator: event.target.value === "point" ? "point" : "comma" })}>
              <option value="comma">Vírgula (1,25)</option>
              <option value="point">Ponto (1.25)</option>
            </select>
          </label>
          <label className="switch">
            <input type="checkbox" checked={value.trailingZeros}
              onChange={(event) => onChange({ ...value, trailingZeros: event.target.checked })} />
            Mostrar zeros finais
          </label>
        </>
      )}
      <NumberField label="Exibir como zero abaixo de" value={value.zeroThreshold} min={0}
        onChange={(zeroThreshold) => onChange({ ...value, zeroThreshold })} />
    </>
  );
}

export function DocumentNumberFormat({ value, onApply, onClose }: {
  value?: NumberFormat;
  onApply: (value?: NumberFormat) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value ?? DEFAULT_NUMBER_FORMAT);
  return (
    <>
      <p className="hint">Define a apresentação das equações que usam o padrão da memória.</p>
      <NumberFormatFields value={draft} onChange={setDraft} />
      <div className="dialog-actions">
        {value && <button onClick={() => onApply()}>Restaurar formato original</button>}
        <button onClick={onClose}>Cancelar</button>
        <button className="primary" onClick={() => onApply(draft)}>Aplicar</button>
      </div>
    </>
  );
}
