import Link from "next/link";
import type { TenantStatus } from "@smartprop/shared";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { NoticeAlerts } from "@/modules/billing/components/notice-alerts";
import type { NoticeView } from "@/modules/billing/lib/notices";
import { BANNER, MESSAGES } from "@/modules/billing/messages";

export interface BlockedSubscriptionProps {
  status: TenantStatus;
  notices: readonly NoticeView[];
  /** Dueño o admin: pueden ir a pagar. El agente solo ve el estado. */
  canPay: boolean;
}

/**
 * Pantalla del panel bloqueado por falta de pago (D11, L11, L12 H2) en cualquier ruta que no sea la de pago. El
 * panel ofrece una sola salida: ir a la pantalla de pago (P8). Los textos son los de `buildBillingNotices`.
 */
export function BlockedSubscription({ status, notices, canPay }: BlockedSubscriptionProps) {
  const title = status === "canceled" ? MESSAGES.canceledTitle : MESSAGES.blockedTitle;
  return (
    <section aria-labelledby="blocked-title" className="max-w-xl space-y-4">
      <h1 id="blocked-title" className="text-2xl font-semibold">
        {title}
      </h1>
      <NoticeAlerts notices={notices} />
      {canPay ? (
        <p>
          <Link href={ROUTES.panelSubscription} className={cn(buttonVariants())}>
            Ir a la pantalla de pago
          </Link>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{BANNER.askOwner}</p>
      )}
      <p className="text-sm text-muted-foreground">
        Es la única acción del panel mientras esté bloqueado. {MESSAGES.contactHint}
      </p>
    </section>
  );
}
