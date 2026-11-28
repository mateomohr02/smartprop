import type { UserRole } from "@smartprop/shared";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { NoPermission } from "@/modules/management/shared/components/screen-states";
import type { Loaded } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { COLLECTION_MESSAGES } from "../messages";

/**
 * Estado de una lectura de cobranzas que fallo con 403. Para un agente es casi siempre que el dueño no activó
 * `agentsCanCollect` (el agente no tiene acceso a las cobranzas salvo que se lo habiliten): se lo explica con ese texto. Para los
 * demas roles es el aviso generico de permiso. La decision es siempre de la API; esto solo elige el texto.
 */
export function CollectionsForbidden({ role }: { role: UserRole }) {
  const t = COLLECTION_MESSAGES.list;
  if (role !== "agent") return <NoPermission />;
  return (
    <StateCard
      titleAs="h2"
      icon={<NavIcon name="lock" className="size-7" />}
      title={t.agentBlockedTitle}
      action={
        <Link href={ROUTES.panelHome} className={cn(buttonVariants({ variant: "outline" }))}>
          Volver al panel
        </Link>
      }
    >
      {t.agentBlockedText}
    </StateCard>
  );
}

/** `true` si la lectura fallo por un 403 de rol (no por la feature apagada). */
export function isForbidden(result: Loaded<unknown>): boolean {
  return !result.ok && result.statusCode === 403 && result.code !== "FEATURE_NOT_AVAILABLE";
}
