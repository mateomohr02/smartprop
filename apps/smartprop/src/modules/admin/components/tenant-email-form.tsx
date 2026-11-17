"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { TenantEmailSender, TenantEmailSenderDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { setEmailDomainStatusAction, updateEmailSenderAction } from "../actions/tenant.actions";
import { applyFieldErrors } from "../lib/form-errors";
import { MESSAGES, failureText } from "../messages";
import { SenderFormResolverSchema, type SenderFormValues } from "../schemas/tenant-forms.schema";
import { EmailDomainBadge } from "./badges";

export interface TenantEmailFormProps {
  tenantId: string;
  sender: TenantEmailSenderDto;
}

const FIELDS = ["fromAddress", "fromName", "replyTo"];

/**
 * Remitente de los emails (D17, D23, L03) y estado del dominio. El remitente tiene que ser del dominio de la
 * inmobiliaria; cambiarlo a otro dominio vuelve el estado a «Sin verificar» (lo decide la API). Marcar el dominio
 * como verificado es manual en el MVP-A (RT-18, checklist guiada) y pide confirmacion.
 */
export function TenantEmailForm({ tenantId, sender }: TenantEmailFormProps) {
  const t = MESSAGES.email;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [confirmVerify, setConfirmVerify] = useState(false);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors },
  } = useForm<SenderFormValues, unknown, TenantEmailSender>({
    resolver: zodResolver(SenderFormResolverSchema),
    defaultValues: {
      fromAddress: sender.fromAddress ?? "",
      fromName: sender.fromName ?? "",
      replyTo: sender.replyTo ?? "",
    },
  });

  const onSubmit = handleSubmit((values) => {
    setMessage(null);
    startTransition(async () => {
      const result = await updateEmailSenderAction(tenantId, values);
      if (result.ok) {
        setMessage({ kind: "success", text: t.done });
        router.refresh();
        return;
      }
      if (result.kind === "validation" || result.kind === "conflict") {
        const general = applyFieldErrors(result.fieldErrors, setFieldError, FIELDS);
        if (general.length > 0 || result.fieldErrors.length === 0) {
          setMessage({ kind: "error", text: general[0] ?? result.message });
        }
        return;
      }
      setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  function setStatus(status: "verified" | "unverified") {
    setMessage(null);
    startTransition(async () => {
      const result = await setEmailDomainStatusAction(tenantId, { status });
      setConfirmVerify(false);
      if (result.ok) {
        setMessage({ kind: "success", text: t.verifiedDone });
        router.refresh();
        return;
      }
      setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  const hasSender = sender.fromAddress !== null;

  return (
    <section
      aria-labelledby="email-title"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="email-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
      <form onSubmit={onSubmit} noValidate aria-label={t.title} className="space-y-3">
        <FormField
          id="em-address"
          label={t.fromAddress}
          hint={t.fromAddressHint}
          error={errors.fromAddress?.message}
        >
          {(control) => (
            <Input
              {...control}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              {...register("fromAddress")}
            />
          )}
        </FormField>
        <FormField id="em-name" label={t.fromName} error={errors.fromName?.message}>
          {(control) => (
            <Input {...control} autoComplete="off" maxLength={100} {...register("fromName")} />
          )}
        </FormField>
        <FormField id="em-reply" label={t.replyTo} error={errors.replyTo?.message}>
          {(control) => (
            <Input
              {...control}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              {...register("replyTo")}
            />
          )}
        </FormField>
        <Button type="submit" disabled={isPending}>
          {isPending ? MESSAGES.common.saving : t.submit}
        </Button>
      </form>

      <div className="space-y-2 border-t border-border pt-3">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {t.domainStatus}: <EmailDomainBadge status={sender.domainStatus} />
        </p>
        <p className="text-xs text-muted-foreground">{hasSender ? t.verifyHint : t.needsSender}</p>
        {hasSender ? (
          sender.domainStatus === "verified" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={() => setStatus("unverified")}
            >
              {t.markUnverified}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={() => setConfirmVerify(true)}
            >
              {t.markVerified}
            </Button>
          )
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmVerify}
        title={t.confirmVerifyTitle}
        confirmLabel={t.confirm}
        pending={isPending}
        onConfirm={() => setStatus("verified")}
        onCancel={() => setConfirmVerify(false)}
      >
        <p>{t.confirmVerifyText}</p>
      </ConfirmDialog>
    </section>
  );
}
