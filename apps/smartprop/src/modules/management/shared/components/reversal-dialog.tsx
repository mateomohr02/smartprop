"use client";

import { REVERSAL_REASON_CODES, ReversalSchema, type ReversalReasonCode } from "@smartprop/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";

/** Motivos de una reversa (codificados: sin texto libre, que podria llevar datos personales). */
export const REVERSAL_REASON_TEXTS: Record<ReversalReasonCode, string> = {
  wrong_amount: "El monto estaba mal",
  wrong_account: "Se cargó en otra caja",
  wrong_contract: "Era de otro contrato",
  duplicate: "Se cargó dos veces",
  entered_in_error: "Se cargó por error",
  other: "Otro motivo",
};

const TEXTS = {
  reason: "Motivo",
  chooseReason: "Elegí un motivo",
  reasonRequired: "Elegí el motivo.",
  cancel: "Cancelar",
  working: "Procesando...",
} as const;

interface FormValues {
  reasonCode: string;
}

export interface ReversalDialogProps {
  open: boolean;
  title: string;
  /** Lo que pasa al confirmar (aviso destacado). */
  warning: string;
  submitLabel: string;
  onClose: () => void;
  /** Devuelve el texto del error si la API rechazo la operacion, o `null` si salio bien (el padre cierra y refresca). */
  onSubmit: (reasonCode: ReversalReasonCode) => Promise<string | null>;
}

/**
 * Reversa o anulacion con motivo codificado (L22): dialogo con el aviso de lo que va a pasar y el motivo obligatorio. El
 * cuerpo se valida con `ReversalSchema` del contrato (React Hook Form). La API decide el rol y el estado: un fallo se
 * muestra en el mismo dialogo.
 */
export function ReversalDialog({
  open,
  title,
  warning,
  submitLabel,
  onClose,
  onSubmit,
}: ReversalDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const form = useForm<FormValues>({ defaultValues: { reasonCode: "" } });
  const { isSubmitting } = form.formState;

  function close() {
    setError(null);
    setFieldError(null);
    form.reset();
    onClose();
  }

  return (
    <Modal open={open} title={title} busy={isSubmitting} onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (values) => {
          setError(null);
          const parsed = ReversalSchema.safeParse(values);
          if (!parsed.success) {
            setFieldError(TEXTS.reasonRequired);
            return;
          }
          setFieldError(null);
          const failure = await onSubmit(parsed.data.reasonCode);
          if (failure === null) {
            form.reset();
            return;
          }
          setError(failure);
        })}
      >
        <Alert variant="warning">{warning}</Alert>
        <FormField id="reversa-motivo" label={TEXTS.reason} error={fieldError ?? undefined}>
          {(control) => (
            <Select {...control} {...form.register("reasonCode")}>
              <option value="">{TEXTS.chooseReason}</option>
              {REVERSAL_REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {REVERSAL_REASON_TEXTS[code]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={close}>
            {TEXTS.cancel}
          </Button>
          <Button type="submit" variant="danger" disabled={isSubmitting}>
            {isSubmitting ? TEXTS.working : submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
