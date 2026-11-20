import { LockIcon } from "@/components/ui/icons";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "../messages";

/**
 * "Disponible en otro plan": estado de la pantalla cuando la API responde 403 `FEATURE_NOT_AVAILABLE` (la feature
 * `blog` no esta en el plan). El plan lo decide la API; el panel solo lo explica y lleva a la suscripcion.
 */
export function BlogLocked() {
  const t = MESSAGES.locked;
  return (
    <section aria-labelledby="blog-locked-title" data-locked="true">
      <StateCard
        titleAs="h1"
        titleId="blog-locked-title"
        icon={<LockIcon className="size-7" />}
        title={t.title}
        action={
          <Link href={ROUTES.panelSubscription} className={cn(buttonVariants())}>
            {t.cta}
          </Link>
        }
      >
        {t.text}
      </StateCard>
    </section>
  );
}
