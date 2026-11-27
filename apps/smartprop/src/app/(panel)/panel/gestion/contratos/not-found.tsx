import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { LEASES_PATH } from "@/modules/management/leases/lib/paths";
import { MESSAGES } from "@/modules/management/leases/messages";
import { NavIcon } from "@/modules/shell/components/nav-icons";

/**
 * El contrato no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue (un
 * recurso ajeno nunca se confirma ni se niega).
 */
export default function LeaseNotFound() {
  const t = MESSAGES.detail;
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title={t.notFoundTitle}
      action={
        <Link href={LEASES_PATH} className={cn(buttonVariants())}>
          {t.notFoundCta}
        </Link>
      }
    >
      {t.notFoundText}
    </StateCard>
  );
}
