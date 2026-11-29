import { settlementLabel, type OwnerPendingDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { settlementPath } from "../lib/paths";
import { SETTLEMENT_MESSAGES } from "../messages";
import { CreateDraftButton } from "./create-draft-button";

const t = SETTLEMENT_MESSAGES.create;

/**
 * Lo pendiente de liquidar de un propietario (`GET /owners/:id/pending`): cobros y gastos sin liquidar (los que quedan fuera
 * de la fecha de corte se marcan), el arrastre de resultados negativos anteriores y el neto estimado. Desde acá se crea el
 * borrador; si ya hay uno abierto en esa moneda se ofrece seguirlo.
 */
export function OwnerPending({ pending }: { pending: OwnerPendingDto }) {
  const money = (amount: number) => formatMoney(amount, pending.currency);
  const empty =
    pending.payments.length === 0 &&
    pending.expenses.length === 0 &&
    pending.carryovers.length === 0;

  if (empty) {
    return (
      <StateCard
        icon={<NavIcon name="list" className="size-7" />}
        title={t.nothingPendingTitle}
        action={
          pending.draftSettlementId ? (
            <Link href={settlementPath(pending.draftSettlementId)} className={cn(buttonVariants())}>
              {t.openDraft}
            </Link>
          ) : null
        }
      >
        {t.nothingPendingText}
      </StateCard>
    );
  }

  return (
    <section aria-labelledby="pendiente-titulo" className="space-y-4">
      <h2 id="pendiente-titulo" className="text-base font-semibold md:text-lg">
        {`${t.pendingTitle} · ${pending.owner.name}`}
      </h2>

      <dl className="card grid gap-3 p-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t.estimatedNet}</dt>
          <dd className="text-lg font-bold tabular-nums">{money(pending.estimatedNet)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.payableBalance}</dt>
          <dd className="font-medium tabular-nums">{money(pending.payableBalance)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.feesToWithdraw}</dt>
          <dd className="font-medium tabular-nums">{money(pending.feesToWithdraw)}</dd>
        </div>
      </dl>

      {pending.payments.length > 0 ? (
        <section aria-labelledby="pendiente-cobros" className="space-y-1">
          <h3 id="pendiente-cobros" className="text-sm font-semibold">
            {t.paymentsTitle}
          </h3>
          <div className="stack-wrap relative card">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.paymentsTitle}</caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.date}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.property}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.gross}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.lateFee}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.fee}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.net}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pending.payments.map((share) => (
                  <tr key={share.id} className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-3 font-normal whitespace-nowrap">
                      {formatLocalDay(share.receivedOn)}
                      {share.withinCutoff ? null : (
                        <p className="mt-1">
                          <Badge tone="muted">{t.outsideCutoff}</Badge>
                        </p>
                      )}
                    </th>
                    <td className="px-3 py-3 break-words" data-label={t.columns.property}>
                      <p>{share.property.address}</p>
                      <p className="text-xs text-muted-foreground">
                        {t.contractOf(share.contract.number)}
                      </p>
                    </td>
                    <td
                      className="px-3 py-3 whitespace-nowrap tabular-nums md:text-right"
                      data-label={t.columns.gross}
                    >
                      {money(share.grossAmount)}
                    </td>
                    <td
                      className="px-3 py-3 whitespace-nowrap tabular-nums md:text-right"
                      data-label={t.columns.lateFee}
                    >
                      {money(share.lateFeeAmount)}
                    </td>
                    <td
                      className="px-3 py-3 whitespace-nowrap tabular-nums md:text-right"
                      data-label={t.columns.fee}
                    >
                      {money(-share.feeAmount)}
                    </td>
                    <td
                      className="px-3 py-3 font-medium whitespace-nowrap tabular-nums md:text-right"
                      data-label={t.columns.net}
                    >
                      {money(share.netAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {pending.expenses.length > 0 ? (
        <section aria-labelledby="pendiente-gastos" className="space-y-1">
          <h3 id="pendiente-gastos" className="text-sm font-semibold">
            {t.expensesTitle}
          </h3>
          <div className="stack-wrap relative card">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.expensesTitle}</caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.date}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.columns.description}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.columns.amount}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pending.expenses.map((share) => (
                  <tr key={share.id} className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-3 font-normal whitespace-nowrap">
                      {formatLocalDay(share.incurredOn)}
                      {share.withinCutoff ? null : (
                        <p className="mt-1">
                          <Badge tone="muted">{t.outsideCutoff}</Badge>
                        </p>
                      )}
                    </th>
                    <td className="px-3 py-3 break-words" data-label={t.columns.description}>
                      <p>{share.description}</p>
                      {share.property ? (
                        <p className="text-xs text-muted-foreground">{share.property.address}</p>
                      ) : null}
                    </td>
                    <td
                      className="px-3 py-3 whitespace-nowrap tabular-nums md:text-right"
                      data-label={t.columns.amount}
                    >
                      {money(-share.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {pending.carryovers.length > 0 ? (
        <section aria-labelledby="pendiente-arrastre" className="space-y-1">
          <h3 id="pendiente-arrastre" className="text-sm font-semibold">
            {t.carryoversTitle}
          </h3>
          <ul className="card divide-y divide-border text-sm">
            {pending.carryovers.map((carry) => (
              <li key={carry.settlementId} className="flex justify-between gap-3 px-3 py-3">
                <span className="break-words">
                  {t.carryoverText(settlementLabel(carry.number))}
                </span>
                <span className="font-medium whitespace-nowrap tabular-nums">
                  {money(carry.amount)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {pending.draftSettlementId ? (
        <Alert variant="info">
          <p>{t.existingDraft}</p>
          <p className="mt-2">
            <Link
              href={settlementPath(pending.draftSettlementId)}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              {t.openDraft}
            </Link>
          </p>
        </Alert>
      ) : (
        <CreateDraftButton
          ownerPersonId={pending.owner.id}
          currency={pending.currency}
          cutoffDate={pending.cutoffDate}
        />
      )}
    </section>
  );
}
