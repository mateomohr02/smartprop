import type { CoverageCurrencyDto, CoverageDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { CASH_TRANSFERS_PATH } from "../lib/paths";
import { COVERAGE_MESSAGES, LIABILITY_LABELS } from "../transfer-messages";

const t = COVERAGE_MESSAGES;

/**
 * Cobertura de fondos de terceros por moneda (INV-07, D48 O-18): lo que hay en cajas de terceros contra lo que se debe a
 * propietarios, depositos, proveedores y honorarios por retirar. Con deficit no se puede retirar nada (O-61). Solo lectura:
 * la cobertura la calcula la API desde el libro; aca nunca se recalcula.
 */
export function CoverageView({ coverage, role }: { coverage: CoverageDto; role: UserRole }) {
  if (coverage.currencies.length === 0) {
    return (
      <StateCard icon={<NavIcon name="shield" className="size-7" />} title={t.emptyTitle}>
        {t.emptyText}
      </StateCard>
    );
  }
  return (
    <div className="space-y-6">
      {coverage.currencies.map((entry) => (
        <CurrencyCoverage key={entry.currency} entry={entry} role={role} />
      ))}
    </div>
  );
}

function CurrencyCoverage({ entry, role }: { entry: CoverageCurrencyDto; role: UserRole }) {
  const id = `cobertura-${entry.currency}`;
  const money = (amount: number) => formatMoney(amount, entry.currency);
  return (
    <section aria-labelledby={id} className="card space-y-4 p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={id} className="text-lg font-semibold">
          {t.currencyTitle(entry.currency)}
        </h2>
        <Badge tone={entry.covered ? "ok" : "err"}>{entry.covered ? t.covered : t.deficit}</Badge>
      </div>

      {entry.covered ? (
        <p className="text-sm text-muted-foreground">{t.coveredText}</p>
      ) : (
        <Alert variant="error">
          <p className="font-medium">{t.deficitTitle}</p>
          <p>{t.deficitText(money(entry.deficit))}</p>
        </Alert>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Metric label={t.summary.thirdPartyCash} value={money(entry.thirdPartyCash)} />
        <Metric label={t.summary.liabilities} value={money(entry.liabilitiesTotal)} />
        <Metric label={t.summary.surplus} value={money(entry.surplus)} />
        <Metric label={t.summary.feesToWithdraw} value={money(entry.feesToWithdraw)} />
        <Metric label={t.summary.ownFunds} value={money(entry.ownFundsInCash)} />
        <Metric label={t.summary.withdrawable} value={money(entry.withdrawable)} strong />
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="stack-wrap relative">
          <table className="stack-table w-full border-collapse text-left text-sm">
            <caption className="pb-2 text-left text-sm font-semibold">{t.cashTitle}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.cashColumns.name}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.cashColumns.balance}
                </th>
              </tr>
            </thead>
            <tbody>
              {entry.cashAccounts.length === 0 ? (
                <tr className="border-t border-border">
                  <td colSpan={2} className="px-3 py-3 text-muted-foreground">
                    {t.noCashAccounts}
                  </td>
                </tr>
              ) : (
                entry.cashAccounts.map((account) => (
                  <tr key={account.id} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-normal break-words">
                      {account.name}
                    </th>
                    <td
                      className="px-3 py-2 whitespace-nowrap md:text-right"
                      data-label={t.cashColumns.balance}
                    >
                      {money(account.balance)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="stack-wrap relative">
          <table className="stack-table w-full border-collapse text-left text-sm">
            <caption className="pb-2 text-left text-sm font-semibold">{t.liabilitiesTitle}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.liabilityColumns.account}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.liabilityColumns.amount}
                </th>
              </tr>
            </thead>
            <tbody>
              {entry.liabilities.map((liability) => (
                <tr key={liability.code} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-normal">
                    {LIABILITY_LABELS[liability.code]}
                  </th>
                  <td
                    className="px-3 py-2 whitespace-nowrap md:text-right"
                    data-label={t.liabilityColumns.amount}
                  >
                    {money(liability.amount)}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-border font-semibold">
                <th scope="row" className="px-3 py-2">
                  {t.liabilitiesTotal}
                </th>
                <td
                  className="px-3 py-2 whitespace-nowrap md:text-right"
                  data-label={t.liabilityColumns.amount}
                >
                  {money(entry.liabilitiesTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Link href={CASH_TRANSFERS_PATH} className={cn(buttonVariants({ variant: "outline" }))}>
          {t.withdrawCta}
        </Link>
        {role !== "owner" ? (
          <p className="text-xs text-muted-foreground">{t.withdrawNote}</p>
        ) : null}
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong ? "text-lg font-bold" : "font-medium")}>{value}</dd>
    </div>
  );
}
