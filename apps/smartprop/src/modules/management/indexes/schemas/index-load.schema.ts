import {
  checkIndexValueDate,
  indexValueDateMessage,
  isLocalDay,
  type IndexSeries,
} from "@smartprop/shared";
import { z } from "zod";
import { parseIndexDecimal } from "../lib/decimal";
import { DECIMAL_ERRORS, INDEXES_MESSAGES } from "../messages";

/** Lo que escribe la persona: fecha (o mes, en el IPC) y el valor como texto. */
export interface IndexLoadInput {
  valueDate: string;
  value: string;
}

export interface IndexLoadOutput {
  valueDate: string;
  valueE6: number;
}

/** El IPC se elige por mes (`AAAA-MM`) y se guarda el dia 1. */
export function normalizeIndexDate(series: IndexSeries, raw: string): string {
  const text = raw.trim();
  return series === "ipc" && /^\d{4}-\d{2}$/.test(text) ? `${text}-01` : text;
}

/**
 * Formulario de carga manual (B5). Reutiliza las reglas de `packages/shared` (`checkIndexValueDate`) y suma la
 * conversion del texto a `valueE6` sin float. `today` es el dia de Buenos Aires: la API tambien rechaza una fecha futura.
 */
export function buildIndexLoadSchema(series: IndexSeries, today: string) {
  const t = INDEXES_MESSAGES.form;
  return z
    .object({ valueDate: z.string(), value: z.string() })
    .superRefine((input, ctx) => {
      const date = normalizeIndexDate(series, input.valueDate);
      if (date === "") {
        ctx.addIssue({ code: "custom", path: ["valueDate"], message: t.dateRequired });
      } else if (!isLocalDay(date)) {
        ctx.addIssue({ code: "custom", path: ["valueDate"], message: t.dateInvalid });
      } else {
        const issue = checkIndexValueDate(series, date, { today });
        if (issue !== null) {
          ctx.addIssue({
            code: "custom",
            path: ["valueDate"],
            message: indexValueDateMessage(issue),
          });
        }
      }
      const parsed = parseIndexDecimal(input.value);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", path: ["value"], message: DECIMAL_ERRORS[parsed.reason] });
      }
    })
    .transform((input): IndexLoadOutput => {
      const parsed = parseIndexDecimal(input.value);
      return {
        valueDate: normalizeIndexDate(series, input.valueDate),
        valueE6: parsed.ok ? parsed.valueE6 : 0,
      };
    });
}
