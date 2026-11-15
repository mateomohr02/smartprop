import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { postListHref, type PostFilters } from "../lib/list-query";
import { MESSAGES } from "../messages";

export interface PostPaginationProps {
  filters: PostFilters;
  page: number;
  totalPages: number;
  total: number;
}

/** Paginacion por enlaces (sin JavaScript): los filtros se conservan en la URL. */
export function PostPagination({ filters, page, totalPages, total }: PostPaginationProps) {
  const t = MESSAGES.list;
  const off = "pointer-events-none opacity-50";
  const link = (target: number, label: string, rel: "prev" | "next") => (
    <Link
      href={`${ROUTES.blog}${postListHref(filters, target)}`}
      rel={rel}
      className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
    >
      {label}
    </Link>
  );
  const disabled = (label: string) => (
    <span
      aria-disabled="true"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), off)}
    >
      {label}
    </span>
  );
  return (
    <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        {t.total(total)} · <span aria-live="polite">{t.page(page, Math.max(totalPages, 1))}</span>
      </p>
      <div className="flex gap-2">
        {page > 1 ? link(page - 1, t.previous, "prev") : disabled(t.previous)}
        {page < totalPages ? link(page + 1, t.next, "next") : disabled(t.next)}
      </div>
    </nav>
  );
}
