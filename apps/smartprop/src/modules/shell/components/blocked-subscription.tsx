import Link from "next/link";
import type { TenantStatus } from "@smartprop/shared";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { NoticeAlerts } from "@/modules/billing/components/notice-alerts";
import type { NoticeView } from "@/modules/billing/lib/notices";
import { BANNER, MESSAGES } from "@/modules/billing/messages";
import { NavIcon } from "./nav-icons";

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
    <section aria-labelledby="blocked-title" className="mx-auto max-w-xl space-y-4">
      <NoticeAlerts notices={notices} />
      <StateCard
        tone="warn"
        titleAs="h1"
        titleId="blocked-title"
        icon={<NavIcon name="lock" className="size-7" />}
        title={title}
        action={
          canPay ? (
            <Link href={ROUTES.panelSubscription} className={cn(buttonVariants())}>
              Ir a la pantalla de pago
            </Link>
          ) : undefined
        }
      >
        {canPay ? null : <p className="mb-2">{BANNER.askOwner}</p>}
        <p>Es la única acción del panel mientras esté bloqueado. {MESSAGES.contactHint}</p>
      </StateCard>
    </section>
  );
}
