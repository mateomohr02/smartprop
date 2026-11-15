import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "../messages";

/** Tarjeta de una seccion con su titulo (`h2`). El `id` enlaza el titulo con la region para los lectores de pantalla. */
export function PanelCard({
  id,
  title,
  className,
  children,
  aside,
}: {
  id: string;
  title: string;
  className?: string;
  children: React.ReactNode;
  /** Algo a la derecha del titulo (un link "Ver el detalle"). */
  aside?: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn("min-w-0 rounded-md border border-border bg-surface p-4", className)}
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-title`} className="text-base font-semibold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * Seccion que el plan no incluye. Es un estado de la pantalla, no un error: la API decide (403
 * `FEATURE_NOT_AVAILABLE`); el panel solo lo explica y lleva a la suscripcion.
 */
export function LockedCard({ id, title }: { id: string; title: string }) {
  const t = MESSAGES.shared;
  return (
    <PanelCard id={id} title={title} className="border-dashed">
      <div data-locked="true" className="space-y-2 text-sm">
        <p className="font-medium">
          <span aria-hidden="true">🔒 </span>
          {t.lockedTitle}
        </p>
        <p className="text-muted-foreground">{t.lockedText}</p>
        <Link
          href={ROUTES.panelSubscription}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          {t.lockedCta}
        </Link>
      </div>
    </PanelCard>
  );
}

/** Una seccion que no pudo cargarse: aviso propio y reintento; las demas siguen funcionando. */
export function SectionError({
  id,
  title,
  retryHref,
}: {
  id: string;
  title: string;
  retryHref: string;
}) {
  const t = MESSAGES.shared;
  return (
    <PanelCard id={id} title={title}>
      <Alert variant="error" className="space-y-2">
        <p>{t.sectionError}</p>
        <Link
          href={retryHref}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground")}
        >
          {t.retry}
        </Link>
      </Alert>
    </PanelCard>
  );
}

export function KpiCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-surface p-4">
      <p className="text-2xl font-semibold">{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
