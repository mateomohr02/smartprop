"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { REVERSAL_REASON_CODES, SettlementReversePaymentSchema } from "@smartprop/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { REVERSAL_REASON_LABELS } from "@/modules/management/collections/messages";
import { reverseSettlementPaymentAction } from "../actions/settlements.actions";
import { SETTLEMENT_MESSAGES, failureText } from "../messages";

const t = SETTLEMENT_MESSAGES.reverse;

interface ReverseValues {
  reasonCode: string;
}

/** Reglas del contrato (`SettlementReversePaymentSchema`) con los textos de la pantalla. */
const ReverseFormSchema = z
  .object({ reasonCode: z.string().min(1, t.reasonRequired) })
  .superRefine((values, ctx) => {
    if (values.reasonCode === "") return;
    const parsed = SettlementReversePaymentSchema.safeParse(values);
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
  });

export interface ReversePaymentDialogProps {
  settlementId: string;
  open: boolean;
  onClose: () => void;
  onDone: (notice: string) => void;
  /** Un 409 cambia el estado que ve la pantalla: se la refresca. */
  onConflict: () => void;
}

/**
 * Reversa del pago (L18-21, O-59): motivo codificado. Solo la ofrece la pantalla al dueño; la API vuelve a decidir (un
 * administrador recibe 403). Si el negativo ya se arrastró a otra liquidación responde 409 `INVALID_TRANSITION`.
 */
export function ReversePaymentDialog({
  settlementId,
  open,
  onClose,
  onDone,
  onConflict,
}: ReversePaymentDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ReverseValues>({
    resolver: zodResolver(ReverseFormSchema),
    mode: "onChange",
    defaultValues: { reasonCode: "" },
  });
  const { errors, isSubmitting } = form.formState;

  function close() {
    onClose();
    setError(null);
    form.reset();
  }

  return (
    <Modal open={open} title={t.title} busy={isSubmitting} onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (values) => {
          setError(null);
          const result = await reverseSettlementPaymentAction(settlementId, {
            reasonCode: values.reasonCode,
          });
          if (result.ok) {
            onClose();
            form.reset();
            onDone(t.done);
            return;
          }
          setError(failureText(result.kind, result.code, result.message, "reverse"));
          if (result.kind === "conflict") onConflict();
        })}
      >
        <Alert variant="warning">{t.warning}</Alert>
        <FormField id="reversa-liq-motivo" label={t.reason} error={errors.reasonCode?.message}>
          {(control) => (
            <Select {...control} {...form.register("reasonCode")}>
              <option value="">{t.chooseReason}</option>
              {REVERSAL_REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {REVERSAL_REASON_LABELS[code]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={close}>
            {t.cancel}
          </Button>
          <Button type="submit" variant="danger" disabled={isSubmitting}>
            {isSubmitting ? t.working : t.submit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
