import { EXPENSE_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { ExpensesTable } from "@/modules/management/expenses/components/expenses-table";
import {
  NO_EXPENSE_FILTERS,
  apiExpenseQuery,
  expenseListHref,
  parseExpenseSearch,
} from "@/modules/management/expenses/lib/list-query";
import { EXPENSE_NEW_PATH } from "@/modules/management/expenses/lib/paths";
import { EXPENSE_MESSAGES, STATUS_LABELS } from "@/modules/management/expenses/messages";
import { loadExpenses } from "@/modules/management/expenses/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Gastos",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G9 · Gastos: lista con filtro por estado (y, desde otras pantallas, por inmueble, proveedor o contrato) y acceso al alta.
 * Dueño y administrador: para un agente la API responde 403 y se explica.
 */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = EXPENSE_MESSAGES.list;
  const { filters, page } = parseExpenseSearch(await searchParams);
  const returnTo = expenseListHref(filters, page);
  const expenses = await loadExpenses(apiExpenseQuery(filters, page), returnTo);
  const scoped =
    filters.propertyId !== "" || filters.supplierId !== "" || filters.contractId !== "";

  const chips = [
    { label: t.allStatuses, status: "" as const },
    ...EXPENSE_STATUSES.map((status) => ({ label: STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: expenseListHref({ ...filters, status: chip.status }),
    active: filters.status === chip.status,
  }));

  return (
    <section className="space-y-4" aria-labelledby="titulo-gastos">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 id="titulo-gastos" className="text-2xl font-bold md:text-3xl">
            {t.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>
        {expenses.ok ? (
          <Link href={EXPENSE_NEW_PATH} className={cn(buttonVariants())}>
            {t.newButton}
          </Link>
        ) : null}
      </div>

      {isFeatureOff(expenses) ? (
        <FeatureUnavailable />
      ) : !expenses.ok && expenses.statusCode === 403 ? (
        <NoPermission />
      ) : !expenses.ok ? (
        <LoadError href={returnTo} />
      ) : expenses.data.total === 0 && filters.status === "" && !scoped ? (
        <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          {scoped ? (
            <p className="text-sm text-muted-foreground">
              {t.scopedNote}{" "}
              <Link
                href={expenseListHref(NO_EXPENSE_FILTERS)}
                className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
              >
                {t.clearScope}
              </Link>
            </p>
          ) : null}
          <FilterChips label={t.filterLabel} chips={chips} />
          {expenses.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <ExpensesTable items={expenses.data.items} />
          )}
          <ListPagination
            page={expenses.data.page}
            totalPages={expenses.data.totalPages}
            total={expenses.data.total}
            hrefFor={(target) => expenseListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
