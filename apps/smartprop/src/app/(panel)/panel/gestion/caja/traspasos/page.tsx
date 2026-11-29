import type { Metadata } from "next";
import { Alert } from "@/components/ui/alert";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import {
  createCashTransferAction,
  reverseCashTransferAction,
} from "@/modules/management/cash/actions/transfers.actions";
import { CashTabs } from "@/modules/management/cash/components/cash-tabs";
import { TransfersManager } from "@/modules/management/cash/components/transfers-manager";
import { CASH_TRANSFERS_PATH, transferListHref } from "@/modules/management/cash/lib/paths";
import {
  apiMovementQuery,
  parseMovementSearch,
} from "@/modules/management/cash/lib/movements-query";
import {
  loadCashAccounts,
  loadCashTransfers,
  loadCoverage,
} from "@/modules/management/cash/server/loaders";
import { TRANSFER_MESSAGES } from "@/modules/management/cash/transfer-messages";
import { DateRangeFilter } from "@/modules/management/shared/components/date-range-filter";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Traspasos entre cajas",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G10 · traspasos entre cajas, depositos y retiro de fondos propios (honorarios), con reversa. Dueño y administrador; el
 * retiro y la reversa son solo del dueño (la API decide). La cobertura se lee para explicar lo retirable; si falla, el
 * retiro igual se puede enviar y la API decide.
 */
export default async function CashTransfersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = TRANSFER_MESSAGES.list;
  const { filters, page, rangeInvalid } = parseMovementSearch(await searchParams);
  const returnTo = transferListHref(filters, page);
  const [session, panel, transfers, accounts, coverage] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadCashTransfers(apiMovementQuery(filters, page), returnTo),
    loadCashAccounts(returnTo),
    loadCoverage(returnTo),
  ]);
  const role = session?.profile.role ?? "agent";
  const hasFilter = filters.from !== "" || filters.to !== "";

  return (
    <section className="space-y-4" aria-labelledby="titulo-traspasos">
      <div className="space-y-1">
        <h1 id="titulo-traspasos" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <CashTabs current="transfers" />

      {isFeatureOff(transfers) ? (
        <FeatureUnavailable />
      ) : (!transfers.ok && transfers.statusCode === 403) ||
        (!accounts.ok && accounts.statusCode === 403) ? (
        <NoPermission />
      ) : !transfers.ok || !accounts.ok ? (
        <LoadError href={returnTo} />
      ) : (
        <>
          <DateRangeFilter
            label={t.filterLabel}
            from={filters.from}
            to={filters.to}
            clearHref={CASH_TRANSFERS_PATH}
            fromLabel={t.filterFrom}
            toLabel={t.filterTo}
            applyLabel={t.filterApply}
            clearLabel={t.filterClear}
          />
          {rangeInvalid ? <Alert variant="warning">{t.rangeInvalid}</Alert> : null}
          <TransfersManager
            transfers={transfers.data.items}
            accounts={accounts.data}
            coverage={coverage.ok ? coverage.data : null}
            role={role}
            today={todayIn(resolveTimezone(sessionTimezone(panel)))}
            filtered={hasFilter}
            createAction={createCashTransferAction}
            reverseAction={reverseCashTransferAction}
          />
          <ListPagination
            page={transfers.data.page}
            totalPages={transfers.data.totalPages}
            total={transfers.data.total}
            hrefFor={(target) => transferListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
