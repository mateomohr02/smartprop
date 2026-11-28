import {
  INSTALLMENT_LINE_KINDS,
  InstallmentLineKindSchema,
  InstallmentLinesReplaceSchema,
  LINE_TEMPLATE_DESCRIPTION_MAX,
  MAX_INSTALLMENT_LINES,
  type InstallmentLineDto,
  type InstallmentLineKind,
} from "@smartprop/shared";
import { z } from "zod";
import { minorToInput, parseMoneyInput } from "@/modules/management/shared/lib/money";
import { MESSAGES } from "../messages";

const t = MESSAGES.editor;

/**
 * Formulario de las lineas de un borrador. El monto es el texto que escribe la persona, siempre en positivo: el signo lo
 * decide el tipo (un `discount` se guarda negativo). A la API viaja un entero en la unidad minima (nunca un `float`).
 */
export const LineFormSchema = z.object({
  kind: InstallmentLineKindSchema,
  description: z
    .string()
    .trim()
    .min(1, t.descriptionRequired)
    .max(LINE_TEMPLATE_DESCRIPTION_MAX, t.descriptionTooLong),
  amount: z.string(),
  templateId: z.string().nullable(),
  reimbursesExpenseId: z.string().nullable(),
});

export const LinesFormSchema = z
  .object({
    lines: z.array(LineFormSchema).min(1, t.noLines).max(MAX_INSTALLMENT_LINES, t.maxLines),
  })
  .superRefine((value, ctx) => {
    value.lines.forEach((line, index) => {
      if (line.amount.trim() === "") {
        ctx.addIssue({
          code: "custom",
          path: ["lines", index, "amount"],
          message: t.amountRequired,
        });
        return;
      }
      const minor = parseMoneyInput(line.amount);
      if (minor === null) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", index, "amount"],
          message: t.amountInvalid,
        });
      } else if (minor < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["lines", index, "amount"],
          message: t.amountPositive,
        });
      }
    });
  });

export type LinesFormValues = z.infer<typeof LinesFormSchema>;
export type LineFormValues = z.infer<typeof LineFormSchema>;

export const EDITABLE_LINE_KINDS: readonly InstallmentLineKind[] = INSTALLMENT_LINE_KINDS;

/** Valores iniciales: el monto sin signo (un descuento se muestra en positivo) y vacio si falta. */
export function linesToForm(lines: readonly InstallmentLineDto[]): LinesFormValues {
  return {
    lines: [...lines]
      .sort((a, b) => a.position - b.position)
      .map((line) => ({
        kind: line.kind,
        description: line.description,
        amount: line.amount === null ? "" : minorToInput(Math.abs(line.amount)),
        templateId: line.templateId,
        reimbursesExpenseId: line.reimbursesExpenseId,
      })),
  };
}

/** Cuerpo de `PUT /installments/:id/lines` a partir del formulario ya validado. */
export function formToPayload(values: LinesFormValues): unknown {
  return {
    lines: values.lines.map((line) => {
      const minor = parseMoneyInput(line.amount) ?? 0;
      return {
        kind: line.kind,
        description: line.description.trim(),
        amount: line.kind === "discount" ? -minor : minor,
        templateId: line.templateId,
        reimbursesExpenseId: line.reimbursesExpenseId,
      };
    }),
  };
}

/** Mensaje del primer problema del cuerpo segun el schema compartido (por ejemplo, el total negativo), o `null`. */
export function payloadProblem(payload: unknown): string | null {
  const parsed = InstallmentLinesReplaceSchema.safeParse(payload);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? t.invalid);
}

/**
 * Total provisorio de lo que se esta escribiendo: suma con signo de las lineas con un monto valido (en `bigint`).
 * `hasMissing` es `true` si alguna linea todavia no tiene un monto valido.
 */
export function formTotal(values: readonly LineFormValues[]): {
  total: bigint;
  hasMissing: boolean;
} {
  let total = 0n;
  let hasMissing = false;
  for (const line of values) {
    const minor = parseMoneyInput(line.amount ?? "");
    if (minor === null || minor < 1) {
      hasMissing = true;
      continue;
    }
    total += line.kind === "discount" ? -BigInt(minor) : BigInt(minor);
  }
  return { total, hasMissing };
}

/** `fieldErrors` de la API (`lines.2.amount`) -> campo del formulario, o `null` si no se muestra en un campo. */
export function formFieldOfLineError(
  apiField: string,
): `lines.${number}.${"amount" | "description" | "kind"}` | null {
  const match = /^lines\.(\d+)\.(amount|description|kind)$/.exec(apiField);
  if (!match) return null;
  return `lines.${Number(match[1])}.${match[2] as "amount" | "description" | "kind"}`;
}
