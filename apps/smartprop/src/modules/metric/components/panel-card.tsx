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
      className={cn("min-w-0 card p-4 md:p-5", className)}
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-title`} className="text-base font-semibold md:text-lg">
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
    <PanelCard id={id} title={title}>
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

/** Flecha de variacion dibujada (trazo de 2): sube, baja o queda igual. Decorativa; el signo y el texto dicen el sentido. */
function DeltaArrow({ direction }: { direction: "up" | "down" | "flat" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      width="10"
      height="10"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {direction === "up" ? <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" /> : null}
      {direction === "down" ? <path d="M6 2v8M2.5 6.5 6 10l3.5-3.5" /> : null}
      {direction === "flat" ? <path d="M2 6h8" /> : null}
    </svg>
  );
}

/**
 * KPI: icono en circulo tintado, cifra grande, etiqueta y, si hay periodo anterior con datos, la variacion en una
 * pildora (el signo y el texto dicen el sentido; el color no es el unico dato). `featured` la pinta en metal azul
 * (texto blanco, contraste AA) para marcar el dato principal de la pantalla.
 */
export function KpiCard({
  label,
  value,
  hint,
  icon,
  delta,
  deltaLabel,
  suffix,
  className,
  featured = false,
  inlineOnMobile = false,
  children,
}: {
  label: string;
  value: string;
  /** Complemento de la cifra ("/ 29"), en tamano chico. */
  suffix?: string | undefined;
  className?: string;
  /** El dato principal: tarjeta de metal azul con texto blanco. */
  featured?: boolean;
  /** En movil el icono va a la izquierda y el dato a la derecha (tarjeta baja); desde `lg` es la tarjeta normal. */
  inlineOnMobile?: boolean;
  /** Pie de la tarjeta (la minibarra de visitas). */
  children?: React.ReactNode;
  hint?: string | undefined;
  icon?: React.ReactNode;
  /** Variacion porcentual respecto del periodo anterior; sin valor: no se muestra (sin base de comparacion). */
  delta?: number | null | undefined;
  /** Texto para lectores de pantalla de la comparacion ("respecto de los 7 dias anteriores"). */
  deltaLabel?: string | undefined;
}) {
  const rounded = delta === null || delta === undefined ? null : Math.round(delta);
  return (
    <div
      className={cn(
        "min-w-0 p-4 md:p-5",
        featured ? "bg-metal-deep text-white shadow-brand rounded-lg" : "card",
        inlineOnMobile && "flex items-center gap-4 lg:block",
        className,
      )}
    >
      <div className={cn("flex items-start justify-between gap-2", inlineOnMobile && "shrink-0")}>
        {icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "flex size-10 items-center justify-center rounded-full sm:size-11",
              featured ? "bg-white/18 text-white" : "bg-primary-soft text-primary",
            )}
          >
            {icon}
          </span>
        ) : null}
        {rounded !== null ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs leading-none font-semibold",
              featured
                ? "bg-white/18 text-white"
                : cn(
                    rounded > 0 && "bg-ok-soft text-ok",
                    rounded < 0 && "bg-err-soft text-err",
                    rounded === 0 && "bg-muted text-muted-foreground",
                  ),
            )}
          >
            <DeltaArrow direction={rounded > 0 ? "up" : rounded < 0 ? "down" : "flat"} />
            {rounded > 0 ? "+" : ""}
            {rounded} %{deltaLabel ? <span className="sr-only"> {deltaLabel}</span> : null}
          </span>
        ) : null}
      </div>
      <div className="min-w-0">
        <div
          className={cn(
            "flex items-baseline",
            icon ? (inlineOnMobile ? "lg:mt-4" : "mt-3 sm:mt-4") : "",
          )}
        >
          <p className="num-display text-2xl font-bold sm:text-3xl">{value}</p>
          {suffix ? (
            <span
              className={cn(
                "ml-1 text-base font-medium",
                featured ? "text-white/85" : "text-muted-foreground",
              )}
            >
              {suffix}
            </span>
          ) : null}
        </div>
        <p className={cn("text-sm", featured ? "text-white/90" : "text-muted-foreground")}>
          {label}
        </p>
        {hint ? (
          <p className={cn("mt-1 text-xs", featured ? "text-white/85" : "text-muted-foreground")}>
            {hint}
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
