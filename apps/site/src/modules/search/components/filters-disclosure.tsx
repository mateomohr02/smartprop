"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

/**
 * En pantallas chicas el formulario de filtros se despliega con un boton (patron de divulgacion: `aria-expanded`
 * y `aria-controls`); desde `md` esta siempre visible. Hay UN solo formulario en el documento (los `id` no se
 * duplican): solo cambia si esta oculto en mobile.
 */
export function FiltersDisclosure({ children }: { children: ReactNode }) {
  const t = useTranslations("search");
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className="border-foreground flex min-h-11 w-full items-center justify-between rounded-md border px-4 font-semibold md:hidden"
      >
        {t("filters")}
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id={id} className={open ? "mt-3 block" : "hidden md:block"}>
        {children}
      </div>
    </div>
  );
}
