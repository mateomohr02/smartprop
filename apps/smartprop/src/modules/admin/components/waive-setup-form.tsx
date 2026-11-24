"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { WaiveSetupRequestSchema, type ChargeDto, type WaiveSetupRequest } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/select";
import { waiveSetupChargeAction } from "../actions/charges.actions";
import { CHARGES, chargeFailureText } from "../charges-messages";
import type { ActionResult } from "../types/action-result";

export type WaiveSetupAction = (
  tenantId: string,
  input: unknown,
) => Promise<ActionResult<ChargeDto>>;

export interface WaiveSetupFormProps {
  tenantId: string;
  /** Se inyecta para probar; por defecto la Server Action. */
  action?: WaiveSetupAction;
}

/**
 * "Bonificar configuracion" (B1, D43). El motivo es obligatorio (3 a 200 caracteres, schema compartido) y la pantalla
 * pide no incluir datos personales: el texto queda guardado en el cobro. Antes de enviar hay una confirmacion; la API
 * responde 409 si la configuracion ya esta paga o bonificada.
 */
export function WaiveSetupForm({ tenantId, action = waiveSetupChargeAction }: WaiveSetupFormProps) {
  const t = CHARGES.waive;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pending, setPending] = useState<WaiveSetupRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<WaiveSetupRequest>({
    resolver: zodResolver(WaiveSetupRequestSchema),
    defaultValues: { reason: "" },
  });

  const askConfirmation = handleSubmit((payload) => {
    setError(null);
    setDone(false);
    setPending(payload);
  });

  function confirm() {
    if (pending === null) return;
    const payload = pending;
    startTransition(async () => {
      const result = await action(tenantId, payload);
      setPending(null);
      if (result.ok) {
        reset({ reason: "" });
        setDone(true);
        router.refresh();
        return;
      }
      const reasonError = result.fieldErrors.find((fieldError) => fieldError.field === "reason");
      if (result.kind === "validation" && reasonError) {
        setFieldError("reason", { type: "server", message: reasonError.message });
        return;
      }
      setError(chargeFailureText(result.kind, result.code, result.message));
    });
  }

  return (
    <section aria-labelledby="waive-title" className="space-y-3 card p-4">
      <h2 id="waive-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {done ? <Alert variant="success">{t.done}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <form onSubmit={askConfirmation} noValidate className="space-y-3" aria-label={t.title}>
        <FormField
          id="wv-reason"
          label={t.reason}
          hint={t.reasonHint}
          error={errors.reason?.message}
        >
          {(control) => <Textarea {...control} rows={3} maxLength={200} {...register("reason")} />}
        </FormField>
        <Button type="submit" variant="outline" disabled={isPending}>
          {isPending ? t.submitting : t.submit}
        </Button>
      </form>

      <ConfirmDialog
        open={pending !== null}
        title={t.confirmTitle}
        confirmLabel={t.confirm}
        danger
        pending={isPending}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      >
        <p>{t.confirmText}</p>
      </ConfirmDialog>
    </section>
  );
}
