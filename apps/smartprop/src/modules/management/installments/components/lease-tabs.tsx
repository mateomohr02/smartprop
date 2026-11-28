import type { UserRole } from "@smartprop/shared";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { adjustmentsOfLeasePath, leaseInstallmentsPath } from "@/modules/management/shared/routes";
import { leasePath } from "@/modules/management/leases/lib/paths";
import { leasePaymentsPath } from "@/modules/management/collections/lib/paths";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";
import { MESSAGES } from "../messages";

export interface LeaseTabsProps {
  leaseId: string;
  active: "summary" | "installments" | "payments";
  role: UserRole;
}

const base =
  "inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium transition-colors duration-150";

/**
 * Pestañas de la ficha del contrato (G5): Resumen, Cuotas y Cobros son pantallas de la ficha (Cobros la ve cualquier rol: para un agente la API decide segun `agentsCanCollect`); «Ajustes» lleva a G7 filtrada por
 * este contrato y solo la ve quien puede resolver ajustes (la API vuelve a decidirlo). Es navegacion por enlaces:
 * funciona sin JavaScript y el estado esta en la URL.
 */
export function LeaseTabs({ leaseId, active, role }: LeaseTabsProps) {
  const t = MESSAGES.tabs;
  const tab = (href: string, label: string, current: boolean) => (
    <li key={href}>
      <Link
        href={href}
        aria-current={current ? "page" : undefined}
        className={cn(
          base,
          current
            ? "border-primary text-primary"
            : "border-transparent text-muted-foreground hover:text-foreground",
        )}
      >
        {label}
      </Link>
    </li>
  );
  return (
    <nav aria-label={t.label} className="border-b border-border">
      <ul className="flex flex-wrap gap-1">
        {tab(leasePath(leaseId), t.summary, active === "summary")}
        {tab(leaseInstallmentsPath(leaseId), t.installments, active === "installments")}
        {tab(leasePaymentsPath(leaseId), COLLECTION_MESSAGES.tabs.payments, active === "payments")}
        {role !== "agent" ? tab(adjustmentsOfLeasePath(leaseId), t.adjustments, false) : null}
      </ul>
    </nav>
  );
}
