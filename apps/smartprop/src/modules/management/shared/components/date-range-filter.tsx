import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface DateRangeFilterProps {
  /** Nombre del grupo para lectores de pantalla («Filtrar por fecha»). */
  label: string;
  from: string;
  to: string;
  /** A donde vuelve «Quitar filtro» (sin fechas, conservando el resto de la URL). */
  clearHref: string;
  /** Otros parametros de la URL que el filtro conserva (por ejemplo la moneda). */
  hidden?: Readonly<Record<string, string>>;
  fromLabel?: string;
  toLabel?: string;
  applyLabel?: string;
  clearLabel?: string;
}

/**
 * Filtro por rango de fechas de las pantallas de gestion. Es un formulario GET: las fechas viajan en la URL (`desde`,
 * `hasta`) y funciona sin JavaScript. Al aplicar, la pagina vuelve a la primera (no se envia `pagina`).
 */
export function DateRangeFilter({
  label,
  from,
  to,
  clearHref,
  hidden = {},
  fromLabel = "Desde",
  toLabel = "Hasta",
  applyLabel = "Filtrar",
  clearLabel = "Quitar filtro",
}: DateRangeFilterProps) {
  return (
    <form method="get" role="search" aria-label={label} className="flex flex-wrap items-end gap-3">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <FormField id="filtro-desde" label={fromLabel} className="w-full sm:w-44">
        {(control) => <Input {...control} type="date" name="desde" defaultValue={from} />}
      </FormField>
      <FormField id="filtro-hasta" label={toLabel} className="w-full sm:w-44">
        {(control) => <Input {...control} type="date" name="hasta" defaultValue={to} />}
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline">
          {applyLabel}
        </Button>
        {from || to ? (
          <Link href={clearHref} className={cn(buttonVariants({ variant: "ghost" }))}>
            {clearLabel}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
