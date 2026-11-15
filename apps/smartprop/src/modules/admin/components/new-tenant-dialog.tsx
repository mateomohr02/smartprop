"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { CreateAdminTenant, CreateAdminTenantResultDto } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { adminTenantPath } from "@/config/routes";
import { createTenantAction } from "../actions/tenant.actions";
import { applyFieldErrors } from "../lib/form-errors";
import { MESSAGES, failureText } from "../messages";
import {
  AR_TIMEZONES,
  CreateTenantFormResolverSchema,
  EMPTY_CREATE_TENANT,
  type CreateTenantFormValues,
} from "../schemas/tenant-forms.schema";

const FIELDS = ["slug", "domain", "timezone", "wave", "legalName", "cuit", "brokerLicense"];

export interface NewTenantDialogProps {
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
}

/**
 * Alta de inmobiliaria (B1, prototipo: "+ Alta (genera comando onboard)"). Crea el `Tenant` en `provisioning` y muestra
 * el comando `onboard`. NO pide ni guarda datos del titular: es una persona y el backoffice no las ve (SEC-15); el
 * titular se invita desde el script, con su email como argumento.
 */
export function NewTenantDialog({
  triggerLabel = MESSAGES.tenants.newButton,
  triggerVariant = "default",
}: NewTenantDialogProps) {
  const t = MESSAGES.create;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateAdminTenantResultDto | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<CreateTenantFormValues, unknown, CreateAdminTenant>({
    resolver: zodResolver(CreateTenantFormResolverSchema),
    defaultValues: EMPTY_CREATE_TENANT,
  });

  function close() {
    setOpen(false);
    setError(null);
    setCreated(null);
    setCopy("idle");
    reset(EMPTY_CREATE_TENANT);
  }

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await createTenantAction(values);
      if (result.ok) {
        setCreated(result.data);
        router.refresh();
        return;
      }
      if (result.kind === "validation" || result.kind === "conflict") {
        const general = applyFieldErrors(result.fieldErrors, setFieldError, FIELDS);
        setError(general[0] ?? (result.fieldErrors.length === 0 ? result.message : null));
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  async function copyCommand(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopy("done");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <>
      <Button type="button" variant={triggerVariant} onClick={() => setOpen(true)}>
        {triggerLabel}
      </Button>
      <Modal
        open={open}
        title={created ? t.createdTitle : t.title}
        onClose={close}
        busy={isPending}
      >
        {created ? (
          <div className="space-y-3">
            <p className="text-sm">{t.createdText}</p>
            <pre
              aria-label="Comando de onboarding"
              className="overflow-x-auto rounded-md border border-border bg-muted p-3 text-sm"
            >
              <code>{created.onboardCommand}</code>
            </pre>
            <p className="text-xs text-muted-foreground">{t.ownerNote}</p>
            <p role="status" className="text-sm text-ok">
              {copy === "done" ? t.copied : copy === "failed" ? t.copyFailed : ""}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyCommand(created.onboardCommand)}
              >
                {t.copy}
              </Button>
              <Button asChild variant="outline">
                <Link href={adminTenantPath(created.id)}>{t.openDetail}</Link>
              </Button>
              <Button type="button" onClick={close}>
                {t.close}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
            <p className="text-sm text-muted-foreground">{t.intro}</p>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <FormField id="nt-slug" label={t.slug} hint={t.slugHint} error={errors.slug?.message}>
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={40}
                  {...register("slug")}
                />
              )}
            </FormField>
            <FormField
              id="nt-domain"
              label={t.domain}
              hint={t.domainHint}
              error={errors.domain?.message}
            >
              {(control) => (
                <Input
                  {...control}
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  {...register("domain")}
                />
              )}
            </FormField>
            <FormField id="nt-timezone" label={t.timezone} error={errors.timezone?.message}>
              {(control) => (
                <>
                  <Input
                    {...control}
                    list="nt-timezones"
                    autoComplete="off"
                    {...register("timezone")}
                  />
                  <datalist id="nt-timezones">
                    {AR_TIMEZONES.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </>
              )}
            </FormField>
            <FormField id="nt-wave" label={t.wave} hint={t.waveHint} error={errors.wave?.message}>
              {(control) => (
                <Select {...control} {...register("wave")}>
                  <option value="1">{MESSAGES.tenants.wave1}</option>
                  <option value="0">{MESSAGES.tenants.wave0}</option>
                </Select>
              )}
            </FormField>
            <FormField
              id="nt-legal"
              label={`${t.legalName} (${t.optional})`}
              error={errors.legalName?.message}
            >
              {(control) => (
                <Input {...control} autoComplete="off" maxLength={200} {...register("legalName")} />
              )}
            </FormField>
            <FormField
              id="nt-cuit"
              label={`${t.cuit} (${t.optional})`}
              error={errors.cuit?.message}
            >
              {(control) => (
                <Input
                  {...control}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={13}
                  {...register("cuit")}
                />
              )}
            </FormField>
            <FormField
              id="nt-license"
              label={`${t.brokerLicense} (${t.optional})`}
              error={errors.brokerLicense?.message}
            >
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  maxLength={80}
                  {...register("brokerLicense")}
                />
              )}
            </FormField>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={close} disabled={isPending}>
                {MESSAGES.common.cancel}
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? t.submitting : t.submit}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
