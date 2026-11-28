import type { SettlementDetailDto } from "@smartprop/shared";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { formatPeriod } from "@/modules/management/shared/lib/dates";
import { groupLines } from "../lib/items";
import { LINE_KIND_LABELS, SETTLEMENT_MESSAGES } from "../messages";

const t = SETTLEMENT_MESSAGES.detail;

/**
 * Líneas de la liquidación agrupadas por inmueble, como en el PDF: cobro, punitorios, honorarios, gastos y el arrastre al
 * final, cada una con su signo (lo que suma o resta al neto). En un borrador son la vista previa. Los importes nunca pasan por
 * `float`: son enteros en la unidad mínima de la moneda de la liquidación.
 */
export function SettlementLines({ settlement }: { settlement: SettlementDetailDto }) {
  const money = (amount: number | bigint) => formatMoney(amount, settlement.currency);
  const groups = groupLines(settlement.lines);

  return (
    <section aria-labelledby="liq-lineas" className="space-y-3">
      <h2 id="liq-lineas" className="text-base font-semibold md:text-lg">
        {t.linesTitle}
      </h2>
      {groups.length === 0 ? <p className="card p-4 text-sm">{t.emptyLines}</p> : null}
      {groups.map((group) => {
        const headingId = `liq-grupo-${group.propertyId ?? "otros"}`;
        return (
          <section key={group.propertyId ?? "otros"} aria-labelledby={headingId}>
            <h3 id={headingId} className="mb-1 text-sm font-semibold break-words">
              {group.address ?? t.noProperty}
            </h3>
            <div className="stack-wrap relative card">
              <table className="stack-table w-full border-collapse text-left text-sm">
                <caption className="sr-only">{group.address ?? t.noProperty}</caption>
                <thead className="text-xs font-medium text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t.lineColumns.concept}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t.lineColumns.period}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t.lineColumns.amount}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.lines.map((line) => (
                    <tr key={line.id} className="border-t border-border align-top">
                      <th scope="row" className="px-3 py-3 font-normal break-words">
                        <p className="font-medium">{line.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {LINE_KIND_LABELS[line.kind]}
                        </p>
                      </th>
                      <td className="px-3 py-3" data-label={t.lineColumns.period}>
                        {line.periodMonth ? formatPeriod(line.periodMonth) : "—"}
                      </td>
                      <td
                        className="px-3 py-3 text-right whitespace-nowrap tabular-nums"
                        data-label={t.lineColumns.amount}
                      >
                        {money(line.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border font-semibold">
                    <th scope="row" colSpan={2} className="px-3 py-2 text-left font-semibold">
                      {t.subtotal}
                    </th>
                    <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                      {money(group.subtotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        );
      })}
    </section>
  );
}

/** Totales con el neto a pagar; el texto aclara qué pasa con un neto cero o negativo. */
export function SettlementTotals({ settlement }: { settlement: SettlementDetailDto }) {
  const money = (amount: number | bigint) => formatMoney(amount, settlement.currency);
  const { totals } = settlement;
  const net = settlement.netAmount;
  const rows: { key: string; label: string; amount: number }[] = [
    { key: "gross", label: t.totals.gross, amount: totals.grossAmount },
    { key: "lateFee", label: t.totals.lateFee, amount: totals.lateFeeAmount },
    { key: "fee", label: t.totals.fee, amount: -totals.feeAmount },
    { key: "expense", label: t.totals.expense, amount: -totals.expenseAmount },
    { key: "carryover", label: t.totals.carryover, amount: totals.carryoverAmount },
  ];
  return (
    <section aria-labelledby="liq-totales" className="card space-y-3 p-4 md:p-5">
      <h2 id="liq-totales" className="text-base font-semibold md:text-lg">
        {t.totalsTitle}
      </h2>
      <dl className="space-y-2 text-sm">
        {rows.map((row) => (
          <div key={row.key} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-medium tabular-nums">{money(row.amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-border pt-2 text-base">
          <dt className="font-semibold">{t.totals.net}</dt>
          <dd className="font-bold tabular-nums">{money(net)}</dd>
        </div>
      </dl>
      <p className="text-sm text-muted-foreground">
        {net > 0 ? t.netPositive : net === 0 ? t.netZero : t.netNegative}
      </p>
    </section>
  );
}
