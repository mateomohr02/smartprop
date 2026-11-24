"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  CreateSetupChargeRequestSchema,
  SETUP_PRICE_VARIANTS,
  isMercadoPagoCheckoutUrl,
  setupLinkTtlHours,
  type AdminPlanDto,
  type ChargeDto,
  type CreateSetupChargeRequest,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatPrice } from "@/modules/billing/lib/format";
import { createSetupChargeAction } from "../actions/charges.actions";
import { CHARGES, VARIANT_LABELS, chargeFailureText } from "../charges-messages";
import { formatDateTime } from "../lib/datetime";
import type { ActionResult } from "../types/action-result";

/** Un plan que se puede elegir para el link: su id (lo exige la API) y los aranceles de configuracion del servidor. */
export type SetupPlanOption = Pick<
  AdminPlanDto,
  "id" | "slug" | "name" | "setupListAmount" | "setupCallAmount"
>;

export type CreateSetupChargeAction = (
  tenantId: string,
  input: unknown,
) => Promise<ActionResult<ChargeDto>>;

export interface SetupChargeFormProps {
  tenantId: string;
  plans: readonly SetupPlanOption[];
  /** `true` si la lista de planes no se pudo cargar. */
  plansError?: boolean;
  /** Zona de la inmobiliaria: el vencimiento se muestra en su calendario. */
  timeZone: string;
  /** Se inyecta para probar; por defecto la Server Action. */
  action?: CreateSetupChargeAction;
}

function amountFor(plan: SetupPlanOption | undefined, variant: "list" | "call"): number {
  if (!plan) return 0;
  return variant === "call" ? plan.setupCallAmount : plan.setupListAmount;
}

/**
 * "Generar link de configuracion" (B1, D43.2). El superadmin elige plan y variante (Lista / En llamada): NO escribe un
 * monto. La pantalla muestra el monto que resulta del plan (el mismo que calcula la API, que es quien decide), la vigencia
 * (48 h en llamada, 7 dias de lista) y, al generarlo, el link con un boton para copiarlo. Generar uno nuevo cancela el anterior.
 * El link solo se muestra si valida como direccion de Mercado Pago.
 */
export function SetupChargeForm({
  tenantId,
  plans,
  plansError = false,
  timeZone,
  action = createSetupChargeAction,
}: SetupChargeFormProps) {
  const t = CHARGES.generate;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<ChargeDto | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const {
    register,
    handleSubmit,
    control,
    setError: setFieldError,
    formState: { errors },
  } = useForm<CreateSetupChargeRequest>({
    resolver: zodResolver(CreateSetupChargeRequestSchema),
    defaultValues: { planId: "", variant: "list" },
  });
  const planId = useWatch({ control, name: "planId" });
  const variant = useWatch({ control, name: "variant" });
  const plan = plans.find((candidate) => candidate.id === planId);
  const amount = amountFor(plan, variant);
  const chargeable = plan !== undefined && amount > 0;

  const onSubmit = handleSubmit((payload) => {
    setError(null);
    setCreated(null);
    setCopyState("idle");
    startTransition(async () => {
      const result = await action(tenantId, payload);
      if (result.ok) {
        setCreated(result.data);
        router.refresh();
        return;
      }
      const planError = result.fieldErrors.find((fieldError) => fieldError.field === "planId");
      if (result.kind === "validation" && planError) {
        setFieldError("planId", { type: "server", message: planError.message });
        return;
      }
      setError(chargeFailureText(result.kind, result.code, result.message));
    });
  });

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  const link = created?.checkoutUrl ?? null;
  const validLink = link !== null && isMercadoPagoCheckoutUrl(link) ? link : null;

  return (
    <section aria-labelledby="setup-charge-title" className="space-y-3 card p-4">
      <h2 id="setup-charge-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {plansError ? <Alert variant="error">{t.plansError}</Alert> : null}
      {plans.length === 0 && !plansError ? <Alert variant="info">{t.noPlans}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <form onSubmit={onSubmit} noValidate className="space-y-3" aria-label={t.title}>
        <FormField id="sc-plan" label={t.plan} error={errors.planId?.message}>
          {(control) => (
            <Select {...control} {...register("planId")} disabled={plans.length === 0}>
              <option value="">{t.planPlaceholder}</option>
              {plans.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{t.variant}</legend>
          <div className="flex flex-wrap gap-4">
            {SETUP_PRICE_VARIANTS.map((option) => (
              <label key={option} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" value={option} {...register("variant")} />
                {VARIANT_LABELS[option]}
              </label>
            ))}
          </div>
        </fieldset>
        <dl className="grid gap-2 text-sm sm:grid-cols-2" aria-live="polite">
          <div>
            <dt className="text-muted-foreground">{t.amount}</dt>
            <dd className="font-medium">
              {plan === undefined
                ? "—"
                : chargeable
                  ? formatPrice({ amount, currency: "ARS" })
                  : t.amountMissing}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.expires}</dt>
            <dd className="font-medium">{t.expiresHours(setupLinkTtlHours(variant))}</dd>
          </div>
        </dl>
        <p className="text-sm text-warn">{t.replaceWarning}</p>
        <Button type="submit" disabled={isPending || !chargeable}>
          {isPending ? t.submitting : t.submit}
        </Button>
      </form>

      {created ? (
        <div className="space-y-2" role="status">
          <p className="font-medium">{t.doneTitle}</p>
          <p className="text-sm">
            {t.doneAmount}: {formatPrice({ amount: created.amount, currency: created.currency })}
            {created.expiresAt
              ? ` · ${t.doneExpires} ${formatDateTime(created.expiresAt, timeZone)}`
              : ""}
          </p>
          {validLink ? (
            <div className="space-y-2">
              <FormField id="sc-link" label={t.linkLabel}>
                {(control) => <Input {...control} readOnly value={validLink} />}
              </FormField>
              <Button type="button" variant="outline" onClick={() => void copy(validLink)}>
                {t.copy}
              </Button>
              {copyState === "copied" ? <p className="text-sm text-ok">{t.copied}</p> : null}
              {copyState === "failed" ? <p className="text-sm text-err">{t.copyFailed}</p> : null}
            </div>
          ) : (
            <Alert variant="error">{t.invalidLink}</Alert>
          )}
        </div>
      ) : null}
    </section>
  );
}
