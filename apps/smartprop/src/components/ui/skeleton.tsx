import { cn } from "@/lib/utils";

/**
 * Bloque de esqueleto: reserva el espacio de lo que va a aparecer, sin saltos de layout. El pulso se anula con
 * `prefers-reduced-motion` (clase `.skeleton` de globals.css). Decorativo: oculto a lectores de pantalla.
 */
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div aria-hidden="true" className={cn("skeleton", className)} {...props} />;
}

/** Contenedor de una pantalla que carga: `aria-busy` y un unico anuncio "cargando" para lectores de pantalla. */
export function LoadingRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-busy="true" className={cn("space-y-4", className)}>
      <p role="status" className="sr-only">
        {label}
      </p>
      {children}
    </section>
  );
}

/** Titulo de pagina + accion, en esqueleto. */
export function SkeletonHeader({ action = false }: { action?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Skeleton className="h-8 w-44" />
      {action ? <Skeleton className="h-11 w-36 rounded-md" /> : null}
    </div>
  );
}

/** Tarjetas KPI en esqueleto (misma grilla que las reales). */
export function SkeletonKpis({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="space-y-3 rounded-md border border-border bg-surface p-4">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
  );
}

/** Tarjeta con titulo y un bloque de contenido (grafico, lista). */
export function SkeletonCard({
  className,
  height = "h-48",
}: {
  className?: string;
  height?: string;
}) {
  return (
    <div className={cn("space-y-4 rounded-md border border-border bg-surface p-4", className)}>
      <Skeleton className="h-5 w-32" />
      <Skeleton className={cn("w-full", height)} />
    </div>
  );
}

/** Lista de filas: tarjetas apiladas en movil, tabla en escritorio (misma altura aproximada). */
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 xl:space-y-0 xl:overflow-hidden xl:rounded-md xl:border xl:border-border xl:bg-surface">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 rounded-md border border-border bg-surface p-4 xl:rounded-none xl:border-0 xl:border-t xl:first:border-t-0"
        >
          <Skeleton className="h-12 w-16 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Barra de filtros en esqueleto. */
export function SkeletonFilters() {
  return (
    <div className="flex flex-wrap gap-3 rounded-md border border-border bg-surface p-4">
      <Skeleton className="h-11 w-full sm:w-48" />
      <Skeleton className="h-11 w-28" />
      <Skeleton className="h-11 w-28" />
    </div>
  );
}

/** Campos de formulario en esqueleto. */
export function SkeletonForm({ fields = 5 }: { fields?: number }) {
  return (
    <div className="space-y-5 rounded-md border border-border bg-surface p-5">
      {Array.from({ length: fields }, (_, index) => (
        <div key={index} className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-11 w-full" />
        </div>
      ))}
      <Skeleton className="h-11 w-36" />
    </div>
  );
}
