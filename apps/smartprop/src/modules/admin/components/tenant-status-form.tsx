"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ADMIN_STATUS_CHANGES,
  type AdminChangeTenantStatus,
  type AdminSettableStatus,
  type TenantStatus,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Select, Textarea } from "@/components/ui/select";
import { changeTenantStatusAction } from "../actions/tenant.actions";
import { MESSAGES, TENANT_STATUS_LABELS, failureText } from "../messages";
import {
  EMPTY_STATUS_FORM,
  StatusFormResolverSchema,
  type StatusFormValues,
} from "../schemas/tenant-forms.schema";

export interface TenantStatusFormProps {
  tenantId: string;
  status: TenantStatus;
}

/**
 * Cambio de estado manual (B1, L11). Exige un motivo de al menos 10 caracteres que queda en la auditoria y pide
 * confirmacion. Pasar de «En alta» a «Activa» tiene una compuerta (dominio, onboarding, checklist, email y smoke
 * test): la API responde 409 `ACTIVATION_BLOCKED` con un error por cada cosa que falta y aca se listan. Ocultar una
 * opcion no es el control de permisos: lo decide la API.
 */
export function TenantStatusForm({ tenantId, status }: TenantStatusFormProps) {
  const t = MESSAGES.status;
  const router = useRouter();
  const targets = ADMIN_STATUS_CHANGES[status];
  const [isPending, startTransition] = useTransition();
  const [pending, setPending] = useState<AdminChangeTenantStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<StatusFormValues, unknown, AdminChangeTenantStatus>({
    resolver: zodResolver(StatusFormResolverSchema),
    defaultValues: EMPTY_STATUS_FORM,
  });

  const askConfirmation = handleSubmit((payload) => {
    setError(null);
    setBlockers([]);
    setDone(false);
    setPending(payload);
  });

  function confirm() {
    if (pending === null) return;
    const payload = pending;
    startTransition(async () => {
      const result = await changeTenantStatusAction(tenantId, payload);
      setPending(null);
      if (result.ok) {
        reset(EMPTY_STATUS_FORM);
        setDone(true);
        router.refresh();
        return;
      }
      if (result.code === "ACTIVATION_BLOCKED") {
        setBlockers(result.fieldErrors.map((fieldError) => fieldError.message));
        return;
      }
      const noteError = result.fieldErrors.find((fieldError) => fieldError.field === "note");
      if (result.kind === "validation" && noteError) {
        setFieldError("note", { type: "server", message: noteError.message });
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  }

  const targetLabel = pending ? t.toLabels[pending.to as AdminSettableStatus] : "";

  return (
    <section
      aria-labelledby="status-title"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="status-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <p className="text-sm">
        {t.current}: <strong>{TENANT_STATUS_LABELS[status]}</strong>
      </p>
      {done ? <Alert variant="success">{t.done}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      {blockers.length > 0 ? (
        <Alert variant="warning" className="space-y-1">
          <p className="font-medium">{t.blockedTitle}</p>
          <p>{t.blockedIntro}</p>
          <ul className="list-disc pl-5">
            {blockers.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noTargets}</p>
      ) : (
        <form onSubmit={askConfirmation} noValidate className="space-y-3" aria-label={t.title}>
          <FormField id="st-to" label={t.target} error={errors.to?.message}>
            {(control) => (
              <Select {...control} {...register("to")}>
                <option value="">Elegí un estado</option>
                {targets.map((target) => (
                  <option key={target} value={target}>
                    {t.toLabels[target]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField id="st-note" label={t.note} hint={t.noteHint} error={errors.note?.message}>
            {(control) => <Textarea {...control} rows={3} maxLength={500} {...register("note")} />}
          </FormField>
          <Button type="submit" disabled={isPending}>
            {isPending ? t.submitting : t.submit}
          </Button>
        </form>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={t.confirmTitle(targetLabel)}
        confirmLabel={t.confirm}
        danger={
          pending?.to === "canceled" ||
          pending?.to === "blocked" ||
          pending?.to === "site_suspended"
        }
        pending={isPending}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      >
        <p>{t.confirmText(targetLabel)}</p>
        {pending?.to === "canceled" ? <p className="mt-2">{t.cancelWarning}</p> : null}
        {pending?.to === "blocked" || pending?.to === "site_suspended" ? (
          <p className="mt-2">{t.suspendWarning}</p>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
