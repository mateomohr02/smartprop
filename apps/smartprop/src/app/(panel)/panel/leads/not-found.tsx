import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "@/modules/lead/messages";

/**
 * El lead no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue (un
 * recurso ajeno nunca se confirma ni se niega).
 */
export default function LeadNotFound() {
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title={MESSAGES.detail.notFoundTitle}
      action={
        <Link href={ROUTES.leads} className={cn(buttonVariants())}>
          {MESSAGES.detail.backToList}
        </Link>
      }
    >
      {MESSAGES.detail.notFoundText}
    </StateCard>
  );
}
