"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  LeasePaymentReverseSchema,
  PAYMENT_REVERSAL_NOTE_MAX,
  REVERSAL_REASON_CODES,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Select, Textarea } from "@/components/ui/select";
import { reversePaymentAction } from "../actions/collections.actions";
import { COLLECTION_MESSAGES, REVERSAL_REASON_LABELS, failureText } from "../messages";

const t = COLLECTION_MESSAGES.reverse;

interface ReverseValues {
  reasonCode: string;
  note: string;
}

/** Reglas del contrato (`LeasePaymentReverseSchema`) con los textos de esta pantalla. */
const ReverseFormSchema = z
  .object({
    reasonCode: z.string().min(1, t.reasonRequired),
    note: z.string().max(PAYMENT_REVERSAL_NOTE_MAX, t.noteTooLong(PAYMENT_REVERSAL_NOTE_MAX)),
  })
  .superRefine((values, ctx) => {
    if (values.reasonCode === "") return;
    const parsed = LeasePaymentReverseSchema.safeParse(values);
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
  });

export interface ReversePaymentProps {
  paymentId: string;
}

/**
 * Reversa de un cobro (L22): motivo codificado y nota de hasta 140 caracteres, con dialogo de confirmacion. Solo la ofrece
 * quien puede (dueño y admin); la API vuelve a decidir, asi que un 403 se muestra como cualquier otro fallo. No hay
 * `Idempotency-Key`: revertir dos veces el mismo cobro responde 409 `ALREADY_REVERSED`.
 */
export function ReversePayment({ paymentId }: ReversePaymentProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ReverseValues>({
    resolver: zodResolver(ReverseFormSchema),
    mode: "onChange",
    defaultValues: { reasonCode: "", note: "" },
  });
  const { errors, isSubmitting } = form.formState;
  const noteLength = (useWatch({ control: form.control, name: "note" }) ?? "").length;

  function close() {
    setOpen(false);
    setError(null);
    form.reset();
  }

  return (
    <div className="space-y-3">
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <Button type="button" variant="danger" onClick={() => setOpen(true)}>
        {t.open}
      </Button>
      <Modal open={open} title={t.title} busy={isSubmitting} onClose={close}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (values) => {
            setError(null);
            const result = await reversePaymentAction(paymentId, {
              reasonCode: values.reasonCode,
              note: values.note,
            });
            if (result.ok) {
              setOpen(false);
              form.reset();
              setNotice(t.done);
              router.refresh();
              return;
            }
            setError(failureText(result.kind, result.code, result.message));
          })}
        >
          <Alert variant="warning">{t.warning}</Alert>
          <FormField id="reversa-motivo" label={t.reason} error={errors.reasonCode?.message}>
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
          <FormField
            id="reversa-nota"
            label={t.note}
            hint={t.noteHint(noteLength, PAYMENT_REVERSAL_NOTE_MAX)}
            error={errors.note?.message}
          >
            {(control) => <Textarea rows={3} {...control} {...form.register("note")} />}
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
    </div>
  );
}
