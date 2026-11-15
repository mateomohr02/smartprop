import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "@/modules/admin/messages";

/** Recurso del backoffice inexistente (la API responde 404 y aca no se distingue el motivo). */
export default function AdminNotFound() {
  return (
    <section className="max-w-xl space-y-3">
      <h1 className="text-2xl font-semibold">{MESSAGES.common.notFoundTitle}</h1>
      <p className="text-muted-foreground">{MESSAGES.common.notFoundText}</p>
      <Link href={ROUTES.adminHome} className={cn(buttonVariants())}>
        {MESSAGES.common.backToTenants}
      </Link>
    </section>
  );
}
