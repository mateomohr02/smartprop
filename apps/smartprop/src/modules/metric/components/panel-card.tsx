import { LockIcon } from "@/components/ui/icons";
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
      className={cn("min-w-0 rounded-md border border-border bg-surface p-4 md:p-5", className)}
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
          <LockIcon className="mr-1.5 inline size-4 align-text-bottom" />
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

/**
 * KPI: icono en circulo tintado, cifra grande, etiqueta y, si hay periodo anterior con datos, la variacion en una
 * pildora (el signo y el texto dicen el sentido; el color no es el unico dato).
 */
export function KpiCard({
  label,
  value,
  hint,
  icon,
  delta,
  deltaLabel,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
  icon?: React.ReactNode;
  /** Variacion porcentual respecto del periodo anterior; sin valor: no se muestra (sin base de comparacion). */
  delta?: number | null | undefined;
  /** Texto para lectores de pantalla de la comparacion ("respecto de los 7 dias anteriores"). */
  deltaLabel?: string | undefined;
}) {
  const rounded = delta === null || delta === undefined ? null : Math.round(delta);
  return (
    <div className="min-w-0 rounded-md border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        {icon ? (
          <span
            aria-hidden="true"
            className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary"
          >
            {icon}
          </span>
        ) : null}
        {rounded !== null ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
              rounded > 0 && "bg-ok-soft text-ok",
              rounded < 0 && "bg-err-soft text-err",
              rounded === 0 && "bg-muted text-muted-foreground",
            )}
          >
            <span aria-hidden="true">{rounded > 0 ? "▲" : rounded < 0 ? "▼" : "="}</span>
            {rounded > 0 ? "+" : ""}
            {rounded} %{deltaLabel ? <span className="sr-only"> {deltaLabel}</span> : null}
          </span>
        ) : null}
      </div>
      <p className={cn("num text-3xl font-semibold tracking-tight", icon ? "mt-3" : "")}>{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
