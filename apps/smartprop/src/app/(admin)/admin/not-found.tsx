import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "@/modules/admin/messages";

/** Recurso del backoffice inexistente (la API responde 404 y aca no se distingue el motivo). */
export default function AdminNotFound() {
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title={MESSAGES.common.notFoundTitle}
      action={
        <Link href={ROUTES.adminHome} className={cn(buttonVariants())}>
          {MESSAGES.common.backToTenants}
        </Link>
      }
    >
      {MESSAGES.common.notFoundText}
    </StateCard>
  );
}
