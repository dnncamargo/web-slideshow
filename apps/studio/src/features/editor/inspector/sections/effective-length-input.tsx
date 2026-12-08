import type { Length } from "@web-slideshow/document-schema";
import {
  convertAuthoringLength,
  parseAuthoringLength,
  serializeAuthoringLength,
  type AuthoringLengthUnit,
} from "@web-slideshow/theme/element-style-defaults";
import { useEffect, useState } from "react";

import { useStudioI18n } from "@/features/i18n/studio-i18n-context";

import { useAuthoringHistory } from "../../authoring-history-context";
import styles from "../../editor-workspace.module.css";
import type { TextStyleInspectorSource } from "../text-style-property";
import { TextStylePropertyMeta } from "./text-style-property-meta";

interface EffectiveLengthInputProps {
  id: string;
  name: string;
  value: Length | undefined;
  inheritedValue?: Length;
  inheritedSource?: "linked" | "theme";
  preferredUnit: AuthoringLengthUnit;
  units: readonly AuthoringLengthUnit[];
  relativeFontSizePx?: number;
  convertValue?: (
    value: Length,
    targetUnit: AuthoringLengthUnit,
  ) => number | undefined;
  convertUndefinedValue?: (targetUnit: AuthoringLengthUnit) => number | undefined;
  conversionUnavailableMessage?: string;
  min?: string;
  step?: string;
  stepByUnit?: Partial<Record<AuthoringLengthUnit, string>>;
  preserveInheritedUnit?: boolean;
  onChange: (value: Length | undefined) => void;
  onReset: () => void;
  disabled?: boolean;
  textStyleSource?: TextStyleInspectorSource;
  textStyleLinkedValue?: unknown;
  textStyleFormatValue?: (value: unknown) => string;
  textStyleOnReset?: () => void;
}

function getInitialUnit(
  value: Length | undefined,
  units: readonly AuthoringLengthUnit[],
  preferredUnit: AuthoringLengthUnit,
): AuthoringLengthUnit {
  const parsed = value === undefined ? undefined : parseAuthoringLength(value);

  return parsed && units.includes(parsed.unit) ? parsed.unit : preferredUnit;
}

export function EffectiveLengthInput({
  id,
  name,
  value,
  inheritedValue,
  inheritedSource = "theme",
  preferredUnit,
  units,
  relativeFontSizePx,
  convertValue,
  convertUndefinedValue,
  conversionUnavailableMessage,
  min,
  step,
  stepByUnit,
  preserveInheritedUnit = false,
  onChange,
  onReset,
  disabled = false,
  textStyleSource,
  textStyleLinkedValue,
  textStyleFormatValue,
  textStyleOnReset,
}: EffectiveLengthInputProps) {
  const { t } = useStudioI18n();
  const authoringHistory = useAuthoringHistory();
  const historyKey = `length:${id}`;
  const historyMeta = { kind: "length.change", labelKey: "history.length.change" };
  const supportedUnitsKey = units.join(",");
  const [unit, setUnit] = useState<AuthoringLengthUnit>(() =>
    getInitialUnit(preserveInheritedUnit ? value ?? inheritedValue : value, units, preferredUnit),
  );
  const [conversionUnavailable, setConversionUnavailable] = useState(false);

  useEffect(() => {
    if (value === undefined) {
      setUnit(getInitialUnit(preserveInheritedUnit ? inheritedValue : value, units, preferredUnit));
      return;
    }

    const parsed = parseAuthoringLength(value);

    if (parsed && units.includes(parsed.unit)) {
      setUnit(parsed.unit);
    }
  }, [inheritedValue, preferredUnit, preserveInheritedUnit, supportedUnitsKey, units, value]);

  const numericValue =
    value === undefined
      ? inheritedValue === undefined
        ? ""
        : (convertAuthoringLength(inheritedValue, unit, relativeFontSizePx) ?? inheritedValue)
      : (convertAuthoringLength(value, unit, relativeFontSizePx) ?? "");
  const inherited = value === undefined;
  const inputStep = stepByUnit?.[unit] ?? step;

  function beginEditing() {
    if (disabled) return;
    authoringHistory?.begin(historyKey, historyMeta);
  }

  function updateValue(nextValue: Length | undefined) {
    if (disabled) return;
    setConversionUnavailable(false);
    if (!authoringHistory) {
      onChange(nextValue);
      return;
    }

    authoringHistory.begin(historyKey, historyMeta);
    authoringHistory.update(historyKey, () => onChange(nextValue));
  }

  return (
    <div className={styles.effectiveNumberControl}>
      <div className={styles.unitInput}>
        <input
          id={id}
          name={name}
          type="number"
          inputMode="decimal"
          {...(min === undefined ? {} : { min })}
          {...(inputStep === undefined ? {} : { step: inputStep })}
          value={numericValue}
          disabled={disabled}
          onFocus={beginEditing}
          onBlur={() => { if (!disabled) authoringHistory?.finish(historyKey); }}
          onChange={(event) => {
            if (disabled) return;
            const nextValue = event.target.value.trim();

            if (nextValue === "") {
              updateValue(undefined);
              return;
            }

            const number = Number(nextValue);

            if (!Number.isFinite(number)) {
              return;
            }

            updateValue(serializeAuthoringLength(number, unit));
          }}
        />

        <select
          id={`${id}-unit`}
          name={`${name}Unit`}
          value={unit}
          disabled={disabled}
          onChange={(event) => {
            if (disabled) return;
            const nextUnit = event.target.value as AuthoringLengthUnit;

            if (!units.includes(nextUnit)) {
              return;
            }

            if (value === undefined) {
              if (convertUndefinedValue) {
                const converted = convertUndefinedValue(nextUnit);
                if (converted === undefined || !Number.isFinite(converted)) {
                  setConversionUnavailable(true);
                  return;
                }
                setConversionUnavailable(false);
                setUnit(nextUnit);
                const nextValue = serializeAuthoringLength(converted, nextUnit);
                if (!authoringHistory) {
                  onChange(nextValue);
                  return;
                }
                authoringHistory.finish(historyKey);
                authoringHistory.discrete(historyMeta, () => onChange(nextValue));
                return;
              }
              setConversionUnavailable(false);
              setUnit(nextUnit);
              return;
            }

            const nextValue = convertValue
              ? convertValue(value, nextUnit)
              : convertAuthoringLength(value, nextUnit, relativeFontSizePx);

            if (nextValue === undefined) {
              setConversionUnavailable(true);
              return;
            }

            setConversionUnavailable(false);
            setUnit(nextUnit);
            if (!authoringHistory) {
              onChange(serializeAuthoringLength(nextValue, nextUnit));
              return;
            }

            authoringHistory.finish(historyKey);
            authoringHistory.discrete(historyMeta, () => {
              onChange(serializeAuthoringLength(nextValue, nextUnit));
            });
          }}
        >
          {units.map((supportedUnit) => (
            <option key={supportedUnit} value={supportedUnit}>
              {supportedUnit}
            </option>
          ))}
        </select>
      </div>

      {conversionUnavailable && conversionUnavailableMessage ? (
        <small role="status">{conversionUnavailableMessage}</small>
      ) : null}

      {textStyleSource === "local" || textStyleSource === "linked" ? (
        <TextStylePropertyMeta
          source={textStyleSource}
          linkedValue={textStyleLinkedValue}
          formatValue={textStyleFormatValue}
          onReset={inherited ? undefined : textStyleOnReset ?? onReset}
        />
      ) : inherited ? (
        <span className={styles.inheritedValueLabel}>
          {inheritedSource === "linked" ? t("inspector.linkedValue") : t("inspector.default")}
        </span>
      ) : (
        <button
          className={styles.effectiveValueReset}
          type="button"
          disabled={disabled}
          title={inheritedSource === "linked" ? t("inspector.resetLinkedOverride") : t("inspector.useThemeDefault")}
          onClick={() => {
            if (disabled) return;
            setConversionUnavailable(false);
            setUnit(preferredUnit);
            if (!authoringHistory) {
              onReset();
              return;
            }

            authoringHistory.finish(historyKey);
            authoringHistory.discrete(
              { kind: "length.reset", labelKey: "history.length.reset" },
              onReset,
            );
          }}
        >
          {inheritedSource === "linked" ? t("inspector.resetLinkedOverride") : t("inspector.default")}
        </button>
      )}
    </div>
  );
}
