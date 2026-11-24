import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CheckoutOutcome } from "../lib/checkout-outcome";
import { formatInstant, formatPrice } from "../lib/format";
import { MESSAGES } from "../messages";

export interface CheckoutResultProps {
  outcome: CheckoutOutcome | null;
  timeZone: string;
}

/**
 * Lo que sigue a un pedido que no redirige: `proration` (monto y link de pago de 48 h), `scheduled` (fecha en que rige y
 * link para autorizar el cobro nuevo) y `applied` (ya rige, sin cobro). Los links ya se validaron como de Mercado Pago
 * (`checkoutOutcome`) y abren en la misma pestana. `subscription` redirige y no pasa por aca.
 */
export function CheckoutResult({ outcome, timeZone }: CheckoutResultProps) {
  const t = MESSAGES.result;
  if (outcome === null) return null;

  if (outcome.kind === "proration") {
    return (
      <section aria-labelledby="resultado-prorrateo" className="space-y-2 card p-4">
        <h3 id="resultado-prorrateo" className="font-semibold">
          {t.prorationTitle}
        </h3>
        <p className="text-sm">{t.prorationText(formatPrice(outcome.price))}</p>
        <p className="text-sm text-muted-foreground">{t.prorationAfter}</p>
        <a href={outcome.url} className={cn(buttonVariants())}>
          {t.prorationButton}
        </a>
      </section>
    );
  }

  if (outcome.kind === "scheduled") {
    return (
      <section aria-labelledby="resultado-programado" className="space-y-2 card p-4">
        <h3 id="resultado-programado" className="font-semibold">
          {t.scheduledTitle}
        </h3>
        <p className="text-sm">{t.scheduledText(formatInstant(outcome.effectiveAt, timeZone))}</p>
        <p className="text-sm text-muted-foreground">{t.scheduledAuthorize}</p>
        <a href={outcome.url} className={cn(buttonVariants())}>
          {t.scheduledButton}
        </a>
      </section>
    );
  }

  if (outcome.kind === "applied") {
    return (
      <Alert variant="success">
        <strong>{t.appliedTitle}.</strong> {t.appliedText}
      </Alert>
    );
  }
  return null;
}
