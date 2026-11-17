"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckoutRequestSchema,
  addDays,
  comparePlans,
  type CheckoutRequest,
  type PlanDto,
  type PlanSlug,
} from "@smartprop/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useCheckout, type CheckoutAction } from "../hooks/use-checkout";
import { formatDay, formatPrice } from "../lib/format";
import { MESSAGES, PLAN_TAGLINES } from "../messages";
import { PlanFeatures } from "./plan-features";

export interface PlanChooserProps {
  /** Planes que se pueden contratar ahora (vendibles, sin el actual). */
  plans: readonly PlanDto[];
  /** `true` si ya hay una suscripcion (cambio de plan) o `false` si es el alta. */
  hasSubscription: boolean;
  /** Server action `checkoutAction`. */
  action: CheckoutAction;
  redirect?: (url: string) => void;
  /** Plan actual y ultimo dia pagado (para el aviso del cambio diferido y para marcar "Tu plan actual"). */
  current?: { slug: PlanSlug; name: string; periodEnd: string | null };
  /** Suscripcion vencida (D24.6): se puede contratar cualquier plan vendible, el actual incluido, para regularizar. */
  overdue?: boolean;
}

/**
 * Elegir plan (alta) o cambiar de plan (P8). Formulario con React Hook Form + el schema compartido
 * `CheckoutRequestSchema`; antes de salir hay una confirmacion con el precio. El cliente solo manda el `planSlug`.
 * El plan nuevo rige cuando Mercado Pago confirma el primer pago (D24): lo dice la confirmacion.
 */
export function PlanChooser({
  plans,
  hasSubscription,
  action,
  redirect,
  current,
  overdue = false,
}: PlanChooserProps) {
  const t = MESSAGES.plans;
  const [confirming, setConfirming] = useState<PlanDto | null>(null);
  const checkout = useCheckout({ action, ...(redirect ? { redirect } : {}) });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CheckoutRequest>({ resolver: zodResolver(CheckoutRequestSchema) });

  if (plans.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {hasSubscription ? t.noOthers : t.noneForSale}
      </p>
    );
  }

  const onSubmit = handleSubmit((values) => {
    const plan = plans.find((candidate) => candidate.slug === values.planSlug);
    if (plan) setConfirming(plan);
  });

  const confirmationText = (plan: PlanDto): string => {
    const price = formatPrice(plan.price);
    if (overdue) return t.confirmOverdueText(price);
    // Downgrade (D24): rige al fin del periodo pagado; el cobro nuevo empieza el dia siguiente.
    if (
      hasSubscription &&
      current &&
      current.periodEnd &&
      comparePlans(plan.slug, current.slug) < 0
    ) {
      return t.confirmDeferredText(
        price,
        plan.name,
        current.name,
        formatDay(addDays(current.periodEnd, 1)),
      );
    }
    return t.confirmText(price);
  };

  const title = hasSubscription ? t.changeHeading : t.subscribeHeading;
  const submitLabel = hasSubscription ? t.continueChange : t.continueSubscribe;

  return (
    <>
      <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={checkout.pending}>
        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold">{title}</legend>
          <ul className="grid gap-3 sm:grid-cols-2">
            {plans.map((plan) => (
              <li key={plan.slug}>
                <label className="flex h-full cursor-pointer flex-col gap-2 rounded-md border border-border bg-surface p-4 has-[:checked]:border-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring">
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      value={plan.slug}
                      aria-describedby={`plan-${plan.slug}-info`}
                      {...register("planSlug")}
                    />
                    <span className="font-semibold">{plan.name}</span>
                    {current?.slug === plan.slug ? (
                      <Badge tone="muted">{t.currentBadge}</Badge>
                    ) : null}
                  </span>
                  <span id={`plan-${plan.slug}-info`} className="space-y-2 text-sm">
                    <span className="block text-base font-medium">
                      {formatPrice(plan.price)}{" "}
                      <span className="text-sm font-normal text-muted-foreground">
                        {t.perMonth}
                      </span>
                    </span>
                    <span className="block text-muted-foreground">{PLAN_TAGLINES[plan.slug]}</span>
                    <PlanFeatures features={plan.features} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {errors.planSlug ? (
            <p role="alert" className="text-sm text-err">
              {t.pickError}
            </p>
          ) : null}
        </fieldset>
        {checkout.error && confirming === null ? (
          <Alert variant="error">{checkout.error}</Alert>
        ) : null}
        <Button type="submit" disabled={checkout.pending}>
          {submitLabel}
        </Button>
      </form>

      <ConfirmDialog
        open={confirming !== null}
        title={
          confirming === null
            ? ""
            : hasSubscription
              ? t.confirmChangeTitle(confirming.name)
              : t.confirmSubscribeTitle(confirming.name)
        }
        confirmLabel={checkout.redirecting ? t.redirecting : t.confirmButton}
        pending={checkout.pending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming) checkout.start(confirming.slug, () => setConfirming(null));
        }}
      >
        {confirming ? <p>{confirmationText(confirming)}</p> : null}
      </ConfirmDialog>
    </>
  );
}
