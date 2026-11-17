"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { AdminTenantDetailDto, UpdateAdminTenant } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { updateTenantAction } from "../actions/tenant.actions";
import { applyFieldErrors } from "../lib/form-errors";
import { MESSAGES, failureText } from "../messages";
import {
  AR_TIMEZONES,
  UpdateTenantFormResolverSchema,
  changedFields,
  type UpdateTenantFormValues,
} from "../schemas/tenant-forms.schema";

const FIELDS = ["domain", "timezone", "wave", "legalName", "cuit", "brokerLicense"];

/** Datos editables de una inmobiliaria (B1). El identificador no se edita; el titular no existe para el backoffice. */
export function TenantDataForm({ tenant }: { tenant: AdminTenantDetailDto }) {
  const t = MESSAGES.data;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{
    kind: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const initial: UpdateTenantFormValues = {
    domain: tenant.domain ?? "",
    timezone: tenant.timezone,
    wave: String(tenant.wave),
    legalName: tenant.legalName ?? "",
    cuit: tenant.cuit ?? "",
    brokerLicense: tenant.brokerLicense ?? "",
  };
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors },
  } = useForm<UpdateTenantFormValues, unknown, UpdateAdminTenant>({
    resolver: zodResolver(UpdateTenantFormResolverSchema),
    defaultValues: initial,
  });

  const onSubmit = handleSubmit((values) => {
    setMessage(null);
    const diff = changedFields(values as Record<string, unknown>, initial);
    if (Object.keys(diff).length === 0) {
      setMessage({ kind: "info", text: MESSAGES.features.unchanged });
      return;
    }
    startTransition(async () => {
      const result = await updateTenantAction(tenant.id, diff);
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

  return (
    <section
      aria-labelledby="data-title"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="data-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {message ? (
        <Alert variant={message.kind === "info" ? "info" : message.kind}>{message.text}</Alert>
      ) : null}
      <form
        onSubmit={onSubmit}
        noValidate
        aria-label={t.title}
        className="grid gap-3 sm:grid-cols-2"
      >
        <FormField id="td-domain" label={t.domain} error={errors.domain?.message}>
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
        <FormField id="td-timezone" label={t.timezone} error={errors.timezone?.message}>
          {(control) => (
            <>
              <Input
                {...control}
                list="td-timezones"
                autoComplete="off"
                {...register("timezone")}
              />
              <datalist id="td-timezones">
                {AR_TIMEZONES.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </>
          )}
        </FormField>
        <FormField id="td-wave" label={t.wave} error={errors.wave?.message}>
          {(control) => (
            <Select {...control} {...register("wave")}>
              <option value="1">{MESSAGES.tenants.wave1}</option>
              <option value="0">{MESSAGES.tenants.wave0}</option>
            </Select>
          )}
        </FormField>
        <FormField
          id="td-legal"
          label={t.legalName}
          hint={t.clearHint}
          error={errors.legalName?.message}
        >
          {(control) => (
            <Input {...control} autoComplete="off" maxLength={200} {...register("legalName")} />
          )}
        </FormField>
        <FormField id="td-cuit" label={t.cuit} hint={t.clearHint} error={errors.cuit?.message}>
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
          id="td-license"
          label={t.brokerLicense}
          hint={t.clearHint}
          error={errors.brokerLicense?.message}
        >
          {(control) => (
            <Input {...control} autoComplete="off" maxLength={80} {...register("brokerLicense")} />
          )}
        </FormField>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={isPending}>
            {isPending ? MESSAGES.common.saving : t.submit}
          </Button>
        </div>
      </form>
    </section>
  );
}
