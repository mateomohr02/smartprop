import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PEOPLE_MESSAGES } from "../messages";

export interface PropertySearchFormProps {
  q: string;
  /** Lista a la que vuelve «Quitar filtros». */
  clearHref: string;
  inputId: string;
}

/** Busqueda por direccion de G3: un formulario GET con un solo campo (la URL guarda la busqueda). */
export function PropertySearchForm({ q, clearHref, inputId }: PropertySearchFormProps) {
  const t = PEOPLE_MESSAGES.properties;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="card flex flex-wrap items-end gap-3 p-4"
    >
      <div className="min-w-0 flex-1 basis-56">
        <label htmlFor={inputId} className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id={inputId}
          name="q"
          type="search"
          maxLength={80}
          defaultValue={q}
          placeholder={t.searchPlaceholder}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button type="submit">{t.filterButton}</Button>
        {q !== "" ? (
          <Button asChild variant="ghost">
            <Link href={clearHref}>{t.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
