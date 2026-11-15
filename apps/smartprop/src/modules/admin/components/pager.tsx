import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MESSAGES } from "../messages";

export interface PagerProps {
  page: number;
  totalPages: number;
  total: number;
  /** Enlace (con basePath implicito) de una pagina; conserva el resto de los filtros. */
  hrefFor: (page: number) => string;
  label?: string;
}

/** Paginacion por enlaces (sin JavaScript): los filtros y las demas secciones se conservan en la URL. */
export function Pager({ page, totalPages, total, hrefFor, label }: PagerProps) {
  const t = MESSAGES.common;
  const disabled = "pointer-events-none opacity-50";
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }));
  return (
    <nav
      aria-label={label ?? t.pagination}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="text-sm text-muted-foreground">
        {t.total(total)} · <span aria-live="polite">{t.page(page, Math.max(totalPages, 1))}</span>
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={hrefFor(page - 1)} rel="prev" className={button}>
            {t.previous}
          </Link>
        ) : (
          <span aria-disabled="true" className={cn(button, disabled)}>
            {t.previous}
          </span>
        )}
        {page < totalPages ? (
          <Link href={hrefFor(page + 1)} rel="next" className={button}>
            {t.next}
          </Link>
        ) : (
          <span aria-disabled="true" className={cn(button, disabled)}>
            {t.next}
          </span>
        )}
      </div>
    </nav>
  );
}
