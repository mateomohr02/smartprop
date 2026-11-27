import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SHARED_MESSAGES } from "../messages";

export interface ListPaginationProps {
  page: number;
  totalPages: number;
  total: number;
  /** Enlace de una pagina (conserva los filtros de la URL). */
  hrefFor: (page: number) => string;
}

/** Paginacion por enlaces (sin JavaScript), con botones de 44 px de alto. */
export function ListPagination({ page, totalPages, total, hrefFor }: ListPaginationProps) {
  const t = SHARED_MESSAGES.pagination;
  const disabled = "pointer-events-none opacity-50";
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }));
  return (
    <nav aria-label={t.label} className="flex flex-wrap items-center justify-between gap-3">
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
