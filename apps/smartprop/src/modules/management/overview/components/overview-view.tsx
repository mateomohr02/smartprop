import type {
  CoverageCurrencyDto,
  CoverageDto,
  ManagementCurrency,
  ManagementOverviewDto,
} from "@smartprop/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { alertListHref } from "@/modules/management/alerts/lib/list-query";
import { COLLECTIONS_PATH } from "@/modules/management/collections/lib/paths";
import { CASH_COVERAGE_PATH } from "@/modules/management/cash/lib/paths";
import { CURRENCY_LABELS } from "@/modules/management/cash/messages";
import { STATUS_LABELS } from "@/modules/management/installments/messages";
import {
  CREATE_PERSON_PATH,
  LEASES_PATH,
  LEASE_NEW_PATH,
} from "@/modules/management/leases/lib/paths";
import { REPORTS_ROUTE } from "@/modules/management/reports/lib/report-query";
import { SETTLEMENTS_PATH } from "@/modules/management/settlements/lib/paths";
import { Fact, Facts } from "@/modules/management/shared/components/facts";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { SETTINGS_PATH } from "@/modules/management/settings/lib/paths";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import {
  collectedPercent,
  isEmptyOverview,
  liveInstallments,
  visibleStatuses,
} from "../lib/overview";
import { MESSAGES } from "../messages";

const t = MESSAGES;
const INLINE_LINK = "inline-flex min-h-11 items-center text-primary underline underline-offset-2";

export interface OverviewViewProps {
  overview: ManagementOverviewDto;
  /** `null` si no se pudo leer la cobertura: la tarjeta lo dice y el resto del resumen sigue. */
  coverage: CoverageDto | null;
}

/**
 * G1 · Resumen de la gestion: contratos activos, cuotas del mes, deuda vencida, lo que hay que liquidar, la cobertura de
 * fondos de terceros y las alertas criticas. Todo viene calculado por la API (por moneda, sin sumar monedas distintas): aca
 * solo se muestra. Cada bloque lleva al lugar donde se resuelve.
 */
export function OverviewView({ overview, coverage }: OverviewViewProps) {
  const asOf = formatLocalDay(overview.asOf);
  const period = formatPeriod(overview.period);
  const { byStatus } = overview.installments;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold md:text-3xl">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.asOf(asOf, period)}</p>
        </div>
        <Link href={SETTINGS_PATH} className={cn(buttonVariants({ variant: "outline" }))}>
          {t.settingsLink}
        </Link>
      </header>

      {isEmptyOverview(overview) ? (
        <StateCard
          icon={<NavIcon name="building" className="size-7" />}
          title={t.empty.title}
          action={
            <>
              <Link href={LEASE_NEW_PATH} className={cn(buttonVariants())}>
                {t.empty.primary}
              </Link>
              <Link
                href={CREATE_PERSON_PATH}
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                {t.empty.secondary}
              </Link>
            </>
          }
        >
          {t.empty.text}
        </StateCard>
      ) : (
        <>
          <section aria-label="Indicadores" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Kpi
              label={t.kpi.contracts}
              figure={String(overview.activeContracts)}
              hint={
                <Link href={LEASES_PATH} className={INLINE_LINK}>
                  {t.kpi.contractsLink}
                </Link>
              }
            />
            <Kpi
              label={t.kpi.installments}
              figure={String(liveInstallments(byStatus))}
              hint={t.kpi.installmentsHint(byStatus.void)}
            />
            <Kpi
              label={t.kpi.critical}
              figure={String(overview.criticalAlerts)}
              tone={overview.criticalAlerts > 0 ? "err" : "default"}
              className="col-span-2 lg:col-span-1"
              hint={
                overview.criticalAlerts > 0 ? (
                  <Link
                    href={alertListHref({ status: "open", severity: "critical", type: "" })}
                    className={INLINE_LINK}
                  >
                    {t.kpi.criticalLink}
                  </Link>
                ) : (
                  <>
                    {t.kpi.criticalNone}
                    {" · "}
                    <Link href={MANAGEMENT_ROUTES.alerts} className={INLINE_LINK}>
                      {t.kpi.allAlertsLink}
                    </Link>
                  </>
                )
              }
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Block
              id="resumen-cuotas"
              title={t.installments.title}
              href={COLLECTIONS_PATH}
              link={t.installments.link}
            >
              {overview.installments.byCurrency.length === 0 &&
              visibleStatuses(byStatus).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.installments.none}</p>
              ) : (
                <>
                  <Facts className="max-w-none">
                    {visibleStatuses(byStatus).map(({ status, count }) => (
                      <Fact key={status} label={STATUS_LABELS[status]}>
                        {count}
                      </Fact>
                    ))}
                  </Facts>
                  {overview.installments.byCurrency.map((row) => {
                    const pct = collectedPercent(row.collectedAmount, row.billedAmount);
                    return (
                      <Currency
                        key={row.currency}
                        currency={row.currency}
                        footer={
                          <div className="flex items-center gap-3 py-2">
                            <div
                              aria-hidden="true"
                              className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
                            >
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {t.installments.collectedShare(pct)}
                            </span>
                          </div>
                        }
                      >
                        <Fact label={t.installments.billed}>
                          {formatMoney(row.billedAmount, row.currency)}
                        </Fact>
                        <Fact label={t.installments.collected} strong>
                          {formatMoney(row.collectedAmount, row.currency)}
                        </Fact>
                      </Currency>
                    );
                  })}
                </>
              )}
            </Block>

            <Block
              id="resumen-mora"
              title={t.overdue.title}
              href={REPORTS_ROUTE}
              link={t.overdue.link}
            >
              {overview.overdue.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.overdue.none}</p>
              ) : (
                overview.overdue.map((row) => (
                  <Currency
                    key={row.currency}
                    currency={row.currency}
                    footer={
                      <p className="pt-1 text-xs text-muted-foreground">
                        {t.overdue.scope(row.installments, row.contracts)}
                      </p>
                    }
                  >
                    <Fact label={t.overdue.capital} strong>
                      <span className="text-err">
                        {formatMoney(row.capitalOverdue, row.currency)}
                      </span>
                    </Fact>
                    <Fact label={t.overdue.lateFee}>
                      {formatMoney(row.lateFeeAccrued, row.currency)}
                    </Fact>
                  </Currency>
                ))
              )}
            </Block>

            <Block
              id="resumen-liquidar"
              title={t.toSettle.title}
              href={SETTLEMENTS_PATH}
              link={t.toSettle.link}
            >
              {overview.toSettle.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.toSettle.none}</p>
              ) : (
                overview.toSettle.map((row) => (
                  <Currency
                    key={row.currency}
                    currency={row.currency}
                    footer={
                      <p className="pt-1 text-xs text-muted-foreground">
                        {t.toSettle.owners(row.owners)}
                      </p>
                    }
                  >
                    <Fact label={t.toSettle.amount} strong>
                      {formatMoney(row.amount, row.currency)}
                    </Fact>
                  </Currency>
                ))
              )}
            </Block>

            <Block
              id="resumen-cobertura"
              title={t.coverage.title}
              href={CASH_COVERAGE_PATH}
              link={t.coverage.link}
            >
              {coverage === null ? (
                <Alert variant="warning">{t.coverage.unavailable}</Alert>
              ) : coverage.currencies.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.coverage.none}</p>
              ) : (
                coverage.currencies.map((entry) => (
                  <CoverageRow key={entry.currency} entry={entry} />
                ))
              )}
            </Block>
          </div>
        </>
      )}
    </div>
  );
}

function Kpi({
  label,
  figure,
  hint,
  tone = "default",
  className,
}: {
  label: string;
  figure: string;
  hint: ReactNode;
  tone?: "default" | "err";
  className?: string;
}) {
  return (
    <div className={cn("card space-y-1 p-4", className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p
        className={cn(
          "font-display text-3xl leading-none font-bold tabular-nums",
          tone === "err" && "text-err",
        )}
      >
        {figure}
      </p>
      <p className="pt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Tarjeta de un bloque del resumen: titulo, contenido y el enlace al lugar donde se resuelve. */
function Block({
  id,
  title,
  href,
  link,
  children,
}: {
  id: string;
  title: string;
  href: string;
  link: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="card flex flex-col gap-3 p-4 md:p-5">
      <h2 id={id} className="text-base font-semibold md:text-lg">
        {title}
      </h2>
      <div className="flex-1 space-y-4">{children}</div>
      <p>
        <Link
          href={href}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          {link}
        </Link>
      </p>
    </section>
  );
}

/** Los importes de una moneda: nunca se suman monedas distintas, cada una lleva su rotulo. */
function Currency({
  currency,
  children,
  footer,
}: {
  currency: ManagementCurrency;
  children: ReactNode;
  /** Lo que no es un dato rotulado (barra, aclaracion): va fuera de la lista de datos. */
  footer?: ReactNode;
}) {
  return (
    <div role="group" aria-label={CURRENCY_LABELS[currency]}>
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {CURRENCY_LABELS[currency]}
      </p>
      <Facts className="max-w-none">{children}</Facts>
      {footer}
    </div>
  );
}

function CoverageRow({ entry }: { entry: CoverageCurrencyDto }) {
  return (
    <div role="group" aria-label={CURRENCY_LABELS[entry.currency]} className="space-y-1.5">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {CURRENCY_LABELS[entry.currency]}
        </span>
        <Badge tone={entry.covered ? "ok" : "err"}>
          {entry.covered ? t.coverage.covered : t.coverage.deficit}
        </Badge>
      </p>
      <p className="text-sm tabular-nums">
        {entry.covered
          ? t.coverage.coveredText
          : t.coverage.deficitText(formatMoney(entry.deficit, entry.currency))}
      </p>
    </div>
  );
}
