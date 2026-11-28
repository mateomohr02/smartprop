import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_SKIP_REASONS,
  AdjustmentSkipReasonSchema,
} from "@smartprop/shared";
import { z } from "zod";
import { parseMoneyInput } from "@/modules/management/shared/lib/money";
import { MESSAGES } from "../messages";

const m = MESSAGES.manualDialog;

/**
 * Monto manual: el monto es el texto que escribe la persona (entero en la unidad minima al enviarlo) y la nota deja
 * constancia. Si el monto nuevo es menor que el vigente, es una baja y hay que confirmarla de forma explicita.
 */
export function manualFormSchema(previousAmount: number) {
  return z
    .object({
      amount: z.string(),
      note: z
        .string()
        .trim()
        .min(1, m.noteRequired)
        .max(ADJUSTMENT_NOTE_MAX, m.noteTooLong(ADJUSTMENT_NOTE_MAX)),
      acknowledge: z.boolean(),
    })
    .superRefine((value, ctx) => {
      if (value.amount.trim() === "") {
        ctx.addIssue({ code: "custom", path: ["amount"], message: m.amountRequired });
        return;
      }
      const minor = parseMoneyInput(value.amount);
      if (minor === null) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: m.amountInvalid });
      } else if (minor < 1) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: m.amountPositive });
      } else if (minor < previousAmount && !value.acknowledge) {
        ctx.addIssue({
          code: "custom",
          path: ["acknowledge"],
          message: MESSAGES.applyDialog.needAcknowledge,
        });
      }
    });
}
export type ManualFormValues = z.infer<ReturnType<typeof manualFormSchema>>;

/** Cuerpo de `POST /adjustments/:id/apply` con monto manual. */
export function manualPayload(values: ManualFormValues, previousAmount: number): unknown {
  const manualAmount = parseMoneyInput(values.amount) ?? 0;
  return {
    manualAmount,
    note: values.note.trim(),
    ...(manualAmount < previousAmount ? { acknowledgeDecrease: true } : {}),
  };
}

export const SkipFormSchema = z.object({
  reason: AdjustmentSkipReasonSchema,
  note: z.string().trim().max(ADJUSTMENT_NOTE_MAX, m.noteTooLong(ADJUSTMENT_NOTE_MAX)),
});
export type SkipFormValues = z.infer<typeof SkipFormSchema>;

export const SKIP_REASONS = ADJUSTMENT_SKIP_REASONS;

/** Cuerpo de `POST /adjustments/:id/skip`: la nota va solo si se escribio. */
export function skipPayload(values: SkipFormValues): unknown {
  return { reason: values.reason, ...(values.note.trim() ? { note: values.note.trim() } : {}) };
}
