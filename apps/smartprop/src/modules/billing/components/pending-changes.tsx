"use client";

import type { CancelPendingChangeResultDto, ChargeDto } from "@smartprop/shared";
import { PLAN_NAMES } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelPendingChangeAction } from "../actions/pending-change.action";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { isAwaitingCredit, isLinkExpired, usableCheckoutUrl } from "../lib/charges";
import { formatInstantTime, formatPrice } from "../lib/format";
import { MESSAGES } from "../messages";
import type { ActionResult } from "../types/action-result";

export type CancelPendingAction = () => Promise<ActionResult<CancelPendingChangeResultDto>>;

export interface PendingChangesProps {
  /** Cobros pendientes de la suscripcion (prorrateo de un upgrade en curso). */
  charges: readonly ChargeDto[];
  /** `true` si hay un cambio programado (plan o periodo): tambien se cancela desde aca. */
  hasScheduledChange: boolean;
  timeZone: string;
  /** Reloj de la pantalla (instante UTC). */
  nowIso: string;
  /** Server action `cancelPendingChangeAction` (se inyecta para probar). */
  action?: CancelPendingAction;
}

/**
 * Cambios pendientes (D43.5, P8): el prorrateo de un upgrade con su link de pago (o "en acreditacion" si el pago esta en
 * proceso, p. ej. Rapipago) y el cambio programado. Explica "un cambio por vez" y deja cancelar el pendiente
 * (`DELETE /billing/pending-change`) con una confirmacion. El link de un cobro vencido, cancelado o cerrado no se muestra.
 */
export function PendingChanges({
  charges,
  hasScheduledChange,
  timeZone,
  nowIso,
  action = cancelPendingChangeAction,
}: PendingChangesProps) {
  const t = MESSAGES.pending;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const nowMs = new Date(nowIso).getTime();
  // La configuracion pendiente se muestra en `SetupStatus` y no se cancela desde aca: solo prorrateos.
  const open = charges.filter(
    (charge) => charge.kind === "proration" && charge.status === "pending",
  );

  if (open.length === 0 && !hasScheduledChange && message === null) return null;

  function cancel() {
    startTransition(async () => {
      const result = await action();
      setConfirming(false);
      if (result.ok) {
        setMessage({ tone: "success", text: t.done });
        router.refresh();
        return;
      }
      if (result.kind === "not_found") {
        setMessage({ tone: "success", text: t.gone });
        router.refresh();
        return;
      }
      const text =
        result.kind === "forbidden"
          ? t.forbidden
          : result.kind === "unavailable"
            ? t.unavailable
            : t.error;
      setMessage({ tone: "error", text });
    });
  }

  return (
    <section aria-labelledby="cambios-pendientes" className="space-y-3 card p-4 md:p-5">
      <h2 id="cambios-pendientes" className="text-lg font-semibold">
        {t.heading}
      </h2>
      {message ? <Alert variant={message.tone}>{message.text}</Alert> : null}
      {open.length > 0 || hasScheduledChange ? (
        <>
          <p className="text-sm text-muted-foreground">
            {open.length === 0 ? t.scheduledOnly : t.oneAtATime}
          </p>
          <ul className="space-y-3">
            {open.map((charge) => {
              const url = usableCheckoutUrl(charge, nowMs);
              const awaiting = isAwaitingCredit(charge);
              const expired = isLinkExpired(charge, nowMs);
              return (
                <li key={charge.id} className="space-y-2 rounded-lg bg-muted/40 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium">
                      {t.prorationHeading(PLAN_NAMES[charge.planSlug])}
                    </h3>
                    {awaiting ? (
                      <Badge tone="warn">{t.awaitingBadge}</Badge>
                    ) : expired ? (
                      <Badge tone="err">{t.expiredBadge}</Badge>
                    ) : (
                      <Badge tone="muted">{t.pendingBadge}</Badge>
                    )}
                  </div>
                  <dl className="grid gap-2 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-muted-foreground">{t.amount}</dt>
                      <dd className="font-medium">
                        {formatPrice({ amount: charge.amount, currency: charge.currency })}
                      </dd>
                    </div>
                    {charge.expiresAt ? (
                      <div>
                        <dt className="text-muted-foreground">{t.expires}</dt>
                        <dd className="font-medium">
                          {formatInstantTime(charge.expiresAt, timeZone)}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {awaiting ? <p className="text-sm">{t.awaitingText}</p> : null}
                  {expired ? <p className="text-sm">{t.expiredText}</p> : null}
                  {url ? (
                    <a href={url} className={cn(buttonVariants({ size: "sm" }))}>
                      {t.payButton}
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => setConfirming(true)}
          >
            {t.cancelButton}
          </Button>
        </>
      ) : null}

      <ConfirmDialog
        open={confirming}
        title={t.confirmTitle}
        confirmLabel={isPending ? t.canceling : t.confirmButton}
        cancelLabel={t.back}
        danger
        pending={isPending}
        onConfirm={cancel}
        onCancel={() => setConfirming(false)}
      >
        <p>{t.confirmText}</p>
      </ConfirmDialog>
    </section>
  );
}
