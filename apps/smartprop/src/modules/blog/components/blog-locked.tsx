import { LockIcon } from "@/components/ui/icons";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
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
    <section
      aria-labelledby="blog-locked-title"
      data-locked="true"
      className="max-w-xl space-y-3 rounded-md border border-dashed border-border bg-surface p-6"
    >
      <h1 id="blog-locked-title" className="text-2xl font-semibold">
        <LockIcon className="mr-1.5 inline size-4 align-text-bottom" />
        {t.title}
      </h1>
      <p className="text-muted-foreground">{t.text}</p>
      <Link href={ROUTES.panelSubscription} className={cn(buttonVariants())}>
        {t.cta}
      </Link>
    </section>
  );
}
