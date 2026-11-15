import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { leadsHref, type LeadFilters } from "../lib/list-query";
import { MESSAGES } from "../messages";

export interface LeadPaginationProps {
  filters: LeadFilters;
  page: number;
  totalPages: number;
  total: number;
}

/** Paginacion por enlaces (sin JavaScript): los filtros se conservan en la URL. */
export function LeadPagination({ filters, page, totalPages, total }: LeadPaginationProps) {
  const t = MESSAGES.list;
  const disabled = "pointer-events-none opacity-50";
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }));
  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        {t.total(total)} · <span aria-live="polite">{t.page(page, Math.max(totalPages, 1))}</span>
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link
            href={`${ROUTES.leads}${leadsHref(filters, page - 1)}`}
            rel="prev"
            className={button}
          >
            {t.previous}
          </Link>
        ) : (
          <span aria-disabled="true" className={cn(button, disabled)}>
            {t.previous}
          </span>
        )}
        {page < totalPages ? (
          <Link
            href={`${ROUTES.leads}${leadsHref(filters, page + 1)}`}
            rel="next"
            className={button}
          >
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
