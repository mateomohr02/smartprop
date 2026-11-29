import { formatMoney } from "@/modules/management/shared/lib/money";
import { REPORT_MESSAGES } from "../messages";

export interface TotalsItem {
  currency: string;
  /** Texto de la cantidad («3 contratos»). */
  count: string;
  /** Pares etiqueta-importe en unidad minima. */
  amounts: readonly { label: string; amount: number }[];
}

/** Totales de un reporte, una tarjeta por moneda: nunca se suman monedas distintas. */
export function ReportTotals({ items, note }: { items: readonly TotalsItem[]; note?: string }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="totales-reporte" className="space-y-2">
      <h2 id="totales-reporte" className="text-sm font-semibold">
        {REPORT_MESSAGES.money.totalsTitle}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.currency} className="card space-y-1 p-4">
            <p className="text-sm font-medium">
              {item.currency} · <span className="text-muted-foreground">{item.count}</span>
            </p>
            <dl className="space-y-0.5 text-sm">
              {item.amounts.map((amount) => (
                <div key={amount.label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{amount.label}</dt>
                  <dd className="font-medium">{formatMoney(amount.amount, item.currency)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </section>
  );
}
