import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { MESSAGES } from "@/modules/user/messages";

/** El agente (u otro rol sin acceso) abre la URL: se ve como una pagina que no existe, sin confirmar que hay una. */
export default function UsersNotFound() {
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title={MESSAGES.notFoundTitle}
      action={
        <Link href={ROUTES.panelHome} className={cn(buttonVariants())}>
          {MESSAGES.backHome}
        </Link>
      }
    >
      {MESSAGES.notFoundText}
    </StateCard>
  );
}
