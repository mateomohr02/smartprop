"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { InstallmentVoidSchema, REVERSAL_REASON_CODES } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { REVERSAL_REASON_LABELS } from "@/modules/management/collections/messages";
import { voidInstallmentAction } from "../actions/installments.actions";
import { MESSAGES, failureText } from "../messages";

const t = MESSAGES.voidIssued;

interface VoidValues {
  reasonCode: string;
}

/** Reglas del contrato (`InstallmentVoidSchema`) con el texto de esta pantalla. */
const VoidFormSchema = z
  .object({ reasonCode: z.string().min(1, t.reasonRequired) })
  .superRefine((values, ctx) => {
    const parsed = InstallmentVoidSchema.safeParse(values);
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
  });

export interface VoidInstallmentProps {
  installmentId: string;
  onVoided: () => void;
  /** 409 que cambia el estado de la cuota: el motivo lo muestra el padre, que sobrevive al refresh. */
  onConflict: (text: string) => void;
}

/**
 * Anular una cuota emitida sin cobros (L22-09): motivo codificado y confirmacion en un dialogo. La API decide todo: con
 * cobros responde 409 `INSTALLMENT_HAS_PAYMENTS` y una segunda anulacion, 409 `ALREADY_REVERSED` (el estado se refresca).
 */
export function VoidInstallment({ installmentId, onVoided, onConflict }: VoidInstallmentProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<VoidValues>({
    resolver: zodResolver(VoidFormSchema),
    mode: "onChange",
    defaultValues: { reasonCode: "" },
  });
  const { errors, isSubmitting } = form.formState;

  function close() {
    setOpen(false);
    setError(null);
    form.reset();
  }

  return (
    <>
      <Button type="button" variant="danger" onClick={() => setOpen(true)}>
        {t.button}
      </Button>
      <Modal open={open} title={t.title} busy={isSubmitting} onClose={close}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (values) => {
            setError(null);
            const result = await voidInstallmentAction(installmentId, {
              reasonCode: values.reasonCode,
            });
            if (result.ok) {
              setOpen(false);
              form.reset();
              onVoided();
              router.refresh();
              return;
            }
            const text = failureText(result.kind, result.code, result.message);
            if (result.code === "ALREADY_REVERSED" || result.code === "INSTALLMENT_HAS_PAYMENTS") {
              // El refresh deja la cuota sin boton de anular y desmonta este dialogo: el aviso se eleva.
              setOpen(false);
              form.reset();
              onConflict(text);
              router.refresh();
              return;
            }
            setError(text);
          })}
        >
          <Alert variant="warning">{t.warning}</Alert>
          <FormField id="anular-motivo" label={t.reason} error={errors.reasonCode?.message}>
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
    </>
  );
}
