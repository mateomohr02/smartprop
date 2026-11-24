"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckoutRequestSchema,
  addDays,
  classifyPlanChange,
  comparePlans,
  type BillingCycle,
  type CheckoutRequest,
  type PlanChangeKind,
  type PlanDto,
  type PlanSlug,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useCheckout, type CheckoutAction } from "../hooks/use-checkout";
import {
  CYCLE_LABELS,
  CYCLE_PRICE_SUFFIX,
  availableCycles,
  hasCyclePrices,
  priceForCycle,
  savingsPercent,
} from "../lib/cycles";
import { formatDay, formatPrice } from "../lib/format";
import { MESSAGES, PLAN_TAGLINES, SETUP_REQUIRED_TEXT } from "../messages";
import { CheckoutResult } from "./checkout-result";
import { PlanFeatures } from "./plan-features";

export interface PlanChooserProps {
  /** Planes que se pueden contratar ahora (vendibles; sin el actual solo si la API no informa precios por periodo). */
  plans: readonly PlanDto[];
  /** `true` si ya hay una suscripcion (cambio de plan) o `false` si es el alta. */
  hasSubscription: boolean;
  /** Server action `checkoutAction`. */
  action: CheckoutAction;
  redirect?: (url: string) => void;
  /** Plan y periodo actuales y ultimo dia pagado (cambio diferido, "Tu plan actual" y reglas de un cambio por vez). */
  current?: { slug: PlanSlug; name: string; periodEnd: string | null; billingCycle?: BillingCycle };
  /** Suscripcion vencida (D24.6): se puede contratar cualquier plan vendible, el actual incluido, para regularizar. */
  overdue?: boolean;
  /**
   * Por que no se puede pedir nada ahora: `setup` (falta pagar la configuracion, D43.3) o `pending` (hay un cambio
   * pendiente: un cambio por vez, D43.5). La API decide igual; esto solo evita un pedido que se sabe que falla.
   */
  locked?: "setup" | "pending" | null;
  timeZone?: string;
}

interface Availability {
  reason: string | null;
  kind: PlanChangeKind | null;
}

/**
 * Elegir plan (alta) o cambiar de plan o de periodo (P8). Formulario con React Hook Form + el schema compartido
 * `CheckoutRequestSchema`; antes de salir hay una confirmacion con el precio. El cliente solo manda `planSlug` y, si la
 * API informa precios por periodo, `billingCycle`. Reglas de D43.5 que se anticipan aca (la API las vuelve a decidir):
 * un cambio por vez, y subir de plan + cambiar de periodo a la vez no se ofrece.
 */
export function PlanChooser({
  plans,
  hasSubscription,
  action,
  redirect,
  current,
  overdue = false,
  locked = null,
  timeZone = "America/Argentina/Buenos_Aires",
}: PlanChooserProps) {
  const t = MESSAGES.plans;
  const router = useRouter();
  const [confirming, setConfirming] = useState<PlanDto | null>(null);
  const checkout = useCheckout({
    action,
    onApplied: () => router.refresh(),
    ...(redirect ? { redirect } : {}),
  });
  const cyclesMode = hasCyclePrices(plans);
  const cycles = availableCycles(plans);
  const defaultCycle: BillingCycle =
    current?.billingCycle && cycles.includes(current.billingCycle)
      ? current.billingCycle
      : "monthly";
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<CheckoutRequest>({
    resolver: zodResolver(CheckoutRequestSchema),
    defaultValues: cyclesMode ? { billingCycle: defaultCycle } : {},
  });
  const watchedCycle = useWatch({ control, name: "billingCycle" });
  const cycle: BillingCycle = cyclesMode ? (watchedCycle ?? defaultCycle) : "monthly";

  if (plans.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {hasSubscription ? t.noOthers : t.noneForSale}
      </p>
    );
  }

  const availability = (plan: PlanDto): Availability => {
    if (cyclesMode && priceForCycle(plan, cycle) === null) {
      return { reason: t.noPriceForCycle, kind: null };
    }
    if (!cyclesMode || overdue || !hasSubscription || !current?.billingCycle) {
      return { reason: null, kind: null };
    }
    const kind = classifyPlanChange(
      { planSlug: current.slug, billingCycle: current.billingCycle },
      { planSlug: plan.slug, billingCycle: cycle },
    );
    if (kind === "same") return { reason: t.sameAsCurrent, kind };
    if (kind === "upgrade_and_cycle_change") {
      return { reason: t.keepCycleToUpgrade(CYCLE_LABELS[current.billingCycle]), kind };
    }
    return { reason: null, kind };
  };

  const onSubmit = handleSubmit((values) => {
    const plan = plans.find((candidate) => candidate.slug === values.planSlug);
    if (!plan) return;
    const { reason } = availability(plan);
    if (reason !== null) {
      setError("planSlug", { type: "validate", message: reason });
      return;
    }
    setConfirming(plan);
  });

  const priceText = (plan: PlanDto): string => {
    const price = priceForCycle(plan, cycle) ?? plan.price;
    return `${formatPrice(price)} ${CYCLE_PRICE_SUFFIX[cycle]}`;
  };

  const kindFor = (plan: PlanDto): PlanChangeKind | null => availability(plan).kind;

  const confirmationText = (plan: PlanDto): string => {
    const price = priceText(plan);
    if (overdue) return t.confirmOverdueText(price);
    const kind = kindFor(plan);
    const periodEnd = current?.periodEnd ?? null;
    // Downgrade (D24): rige al fin del periodo pagado; el cobro nuevo empieza el dia siguiente.
    if (hasSubscription && current && periodEnd) {
      const downgrade =
        kind === "downgrade" || (kind === null && comparePlans(plan.slug, current.slug) < 0);
      const day = formatDay(addDays(periodEnd, 1));
      if (downgrade) return t.confirmDeferredText(price, plan.name, current.name, day);
      if (kind === "cycle_change") return t.confirmCycleText(price, CYCLE_LABELS[cycle], day);
    }
    if (kind === "upgrade") return t.confirmProrationText(plan.name);
    return t.confirmText(price);
  };

  const confirmTitle = (plan: PlanDto): string => {
    if (!hasSubscription) return t.confirmSubscribeTitle(plan.name);
    return kindFor(plan) === "cycle_change"
      ? t.confirmCycleTitle(CYCLE_LABELS[cycle])
      : t.confirmChangeTitle(plan.name);
  };

  const title = hasSubscription ? t.changeHeading : t.subscribeHeading;
  const submitLabel = hasSubscription ? t.continueChange : t.continueSubscribe;
  const lockText =
    locked === "setup"
      ? SETUP_REQUIRED_TEXT
      : locked === "pending"
        ? MESSAGES.pending.oneAtATime
        : null;
  const planError = errors.planSlug;

  return (
    <>
      <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={checkout.pending}>
        {lockText ? (
          <Alert variant="info" data-locked-reason={locked}>
            {lockText}
          </Alert>
        ) : null}
        <fieldset disabled={locked !== null} className="space-y-3">
          <legend className="text-lg font-semibold">{title}</legend>
          {cyclesMode ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t.cycleLegend}</legend>
              <div className="flex flex-wrap gap-2">
                {cycles.map((option) => (
                  <label
                    key={option}
                    className="flex h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm ring-1 ring-brand-100 ring-inset has-[:checked]:bg-primary-soft has-[:checked]:font-semibold has-[:checked]:text-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:opacity-50"
                  >
                    <input type="radio" value={option} {...register("billingCycle")} />
                    {CYCLE_LABELS[option]}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <ul className="grid gap-3 sm:grid-cols-2">
            {plans.map((plan) => {
              const { reason } = availability(plan);
              const price = priceForCycle(plan, cycle);
              const savings = cyclesMode ? savingsPercent(plan, cycle) : 0;
              return (
                <li key={plan.slug}>
                  <label className="flex h-full cursor-pointer flex-col gap-2 card p-4 has-[:checked]:ring-2 has-[:checked]:ring-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring">
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        value={plan.slug}
                        disabled={reason !== null}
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
                        {price ? formatPrice(price) : "—"}{" "}
                        <span className="text-sm font-normal text-muted-foreground">
                          {CYCLE_PRICE_SUFFIX[cycle]}
                        </span>
                      </span>
                      {savings > 0 ? (
                        <span className="block text-ok">{t.cycleSavings(savings)}</span>
                      ) : null}
                      {reason ? (
                        <span className="block text-muted-foreground">{reason}</span>
                      ) : null}
                      <span className="block text-muted-foreground">
                        {PLAN_TAGLINES[plan.slug]}
                      </span>
                      <PlanFeatures features={plan.features} />
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {planError ? (
            <p role="alert" className="text-sm text-err">
              {planError.type === "validate" && planError.message ? planError.message : t.pickError}
            </p>
          ) : null}
        </fieldset>
        {checkout.error && confirming === null ? (
          <Alert variant="error">{checkout.error}</Alert>
        ) : null}
        <Button type="submit" disabled={checkout.pending || locked !== null}>
          {submitLabel}
        </Button>
      </form>

      <CheckoutResult outcome={checkout.outcome} timeZone={timeZone} />

      <ConfirmDialog
        open={confirming !== null}
        title={confirming === null ? "" : confirmTitle(confirming)}
        confirmLabel={
          checkout.redirecting
            ? t.redirecting
            : confirming !== null && kindFor(confirming) === "upgrade"
              ? t.confirmContinue
              : t.confirmButton
        }
        pending={checkout.pending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (!confirming) return;
          const request: CheckoutRequest = {
            planSlug: confirming.slug,
            ...(cyclesMode ? { billingCycle: cycle } : {}),
          };
          checkout.start(request, () => setConfirming(null));
        }}
      >
        {confirming ? <p>{confirmationText(confirming)}</p> : null}
      </ConfirmDialog>
    </>
  );
}
