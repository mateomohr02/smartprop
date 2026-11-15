import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "@/modules/lead/messages";

/**
 * El lead no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue (un
 * recurso ajeno nunca se confirma ni se niega).
 */
export default function LeadNotFound() {
  return (
    <section className="max-w-xl space-y-3">
      <h1 className="text-2xl font-semibold">{MESSAGES.detail.notFoundTitle}</h1>
      <p className="text-muted-foreground">{MESSAGES.detail.notFoundText}</p>
      <Link href={ROUTES.leads} className={cn(buttonVariants())}>
        {MESSAGES.detail.backToList}
      </Link>
    </section>
  );
}
