"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  SetTenantComplimentaryRequestSchema,
  type AdminComplimentaryDto,
  type AdminTenantDetailDto,
  type SetTenantComplimentaryRequest,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/select";
import {
  clearTenantComplimentaryAction,
  setTenantComplimentaryAction,
} from "../actions/complimentary.actions";
import { CHARGES, chargeFailureText } from "../charges-messages";
import { formatDateTime } from "../lib/datetime";
import type { ActionResult } from "../types/action-result";

export type SetComplimentaryAction = (
  tenantId: string,
  input: unknown,
) => Promise<ActionResult<AdminTenantDetailDto>>;
export type ClearComplimentaryAction = (
  tenantId: string,
) => Promise<ActionResult<AdminTenantDetailDto>>;

export interface TenantComplimentaryProps {
  tenantId: string;
  /** Marca actual (`null` = sin bonificar). */
  complimentary: AdminComplimentaryDto | null;
  timeZone: string;
  /** Se inyectan para probar; por defecto las Server Actions. */
  setAction?: SetComplimentaryAction;
  clearAction?: ClearComplimentaryAction;
}

type Confirming =
  { kind: "set"; payload: SetTenantComplimentaryRequest } | { kind: "clear" } | null;

/**
 * "Bonificacion de la suscripcion" (B1, D45). Muestra si la inmobiliaria esta bonificada (motivo y desde cuando) y deja
 * bonificarla (motivo obligatorio, 3 a 200 caracteres) o quitar la marca, siempre con confirmacion. Solo informa y
 * pide: el rol y el 2FA los decide la API.
 */
export function TenantComplimentary({
  tenantId,
  complimentary,
  timeZone,
  setAction = setTenantComplimentaryAction,
  clearAction = clearTenantComplimentaryAction,
}: TenantComplimentaryProps) {
  const t = CHARGES.complimentary;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<SetTenantComplimentaryRequest>({
    resolver: zodResolver(SetTenantComplimentaryRequestSchema),
    defaultValues: { reason: "" },
  });

  const askSet = handleSubmit((payload) => {
    setError(null);
    setDone(null);
    setConfirming({ kind: "set", payload });
  });

  function askClear() {
    setError(null);
    setDone(null);
    setConfirming({ kind: "clear" });
  }

  function confirm() {
    if (confirming === null) return;
    const current = confirming;
    startTransition(async () => {
      const result =
        current.kind === "set"
          ? await setAction(tenantId, current.payload)
          : await clearAction(tenantId);
      setConfirming(null);
      if (result.ok) {
        reset({ reason: "" });
        setDone(current.kind === "set" ? t.setDone : t.clearDone);
        router.refresh();
        return;
      }
      const reasonError = result.fieldErrors.find((fieldError) => fieldError.field === "reason");
      if (current.kind === "set" && result.kind === "validation" && reasonError) {
        setFieldError("reason", { type: "server", message: reasonError.message });
        return;
      }
      setError(chargeFailureText(result.kind, result.code, result.message));
    });
  }

  const isSet = confirming?.kind === "set";
  return (
    <section aria-labelledby="complimentary-title" className="space-y-3 card p-4">
      <h2 id="complimentary-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {done ? <Alert variant="success">{done}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      {complimentary ? (
        <div data-state="complimentary" className="space-y-3">
          <p className="text-sm font-medium">{t.on}</p>
          <dl className="grid gap-1 text-sm">
            <div>
              <dt className="inline text-muted-foreground">{t.reasonLabel}: </dt>
              <dd className="inline">{complimentary.reason}</dd>
            </div>
            <div>
              <dt className="inline text-muted-foreground">{t.since}: </dt>
              <dd className="inline">{formatDateTime(complimentary.since, timeZone)}</dd>
            </div>
          </dl>
          <Button type="button" variant="outline" disabled={isPending} onClick={askClear}>
            {isPending && !isSet ? t.clearing : t.clear}
          </Button>
        </div>
      ) : (
        <div data-state="not-complimentary" className="space-y-3">
          <p className="text-sm text-muted-foreground">{t.off}</p>
          <form onSubmit={askSet} noValidate className="space-y-3" aria-label={t.set}>
            <FormField
              id="cp-reason"
              label={t.reasonLabel}
              hint={t.reasonHint}
              error={errors.reason?.message}
            >
              {(control) => (
                <Textarea {...control} rows={3} maxLength={200} {...register("reason")} />
              )}
            </FormField>
            <Button type="submit" variant="outline" disabled={isPending}>
              {isPending && isSet ? t.setting : t.set}
            </Button>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={confirming !== null}
        title={isSet ? t.setConfirmTitle : t.clearConfirmTitle}
        confirmLabel={isSet ? t.setConfirm : t.clearConfirm}
        danger
        pending={isPending}
        onConfirm={confirm}
        onCancel={() => setConfirming(null)}
      >
        <p>{isSet ? t.setConfirmText : t.clearConfirmText}</p>
      </ConfirmDialog>
    </section>
  );
}
