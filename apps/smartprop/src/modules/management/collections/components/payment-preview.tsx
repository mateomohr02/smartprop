import type { ManagementCurrency, PaymentPreviewDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { LINE_KIND_LABELS } from "@/modules/management/installments/messages";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { COLLECTION_MESSAGES } from "../messages";

export interface PaymentPreviewProps {
  /** `null` mientras el formulario no tiene un monto y una fecha que alcancen para calcular. */
  preview: PaymentPreviewDto | null;
  currency: ManagementCurrency;
}

const t = COLLECTION_MESSAGES.preview;

/**
 * Vista previa de la imputacion (L17): a que cuotas y lineas se imputa el cobro, cuanto va a punitorios y como queda cada
 * cuota. La calcula el cliente con `allocatePayment`; la API la recalcula al registrar. Se anuncia con `aria-live`
 * para que quien usa un lector de pantalla oiga el cambio al escribir el monto.
 */
export function PaymentPreview({ preview, currency }: PaymentPreviewProps) {
  const money = (amount: number) => formatMoney(amount, currency);
  return (
    <section
      aria-labelledby="vista-previa-titulo"
      aria-live="polite"
      className="card space-y-3 p-4 md:p-5"
    >
      <h2 id="vista-previa-titulo" className="text-base font-semibold md:text-lg">
        {t.title}
      </h2>
      {preview === null ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">{t.total}</dt>
              <dd className="num-display text-xl font-bold">{money(preview.amount)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t.toCapital}</dt>
              <dd className="font-medium tabular-nums">{money(preview.principalAmount)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t.toLateFee}</dt>
              <dd className="font-medium tabular-nums">{money(preview.lateFeeAmount)}</dd>
            </div>
          </dl>
          <ul className="divide-y divide-border">
            {preview.installments.map((installment) => (
              <li key={installment.installmentId} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    {formatPeriod(installment.periodMonth)}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {formatLocalDay(installment.dueDate)}
                    </span>
                  </p>
                  <Badge tone={installment.statusAfter === "paid" ? "ok" : "warn"}>
                    {installment.statusAfter === "paid"
                      ? t.installmentSettled
                      : t.installmentPartial}
                  </Badge>
                </div>
                <ul className="mt-2 space-y-1 text-sm">
                  {preview.allocations
                    .filter((allocation) => allocation.installmentId === installment.installmentId)
                    .map((allocation) => (
                      <li
                        key={`${allocation.installmentLineId ?? "late-fee"}`}
                        className="flex flex-wrap justify-between gap-2"
                      >
                        <span>
                          {allocation.kind === "late_fee" || allocation.lineKind === null
                            ? t.lateFeeLine
                            : LINE_KIND_LABELS[allocation.lineKind]}
                        </span>
                        <span className="font-medium tabular-nums">{money(allocation.amount)}</span>
                      </li>
                    ))}
                </ul>
                {installment.statusAfter !== "paid" || installment.lateFeeUnpaidAfter > 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {[
                      installment.capitalPendingAfter > 0
                        ? t.leftPending(money(installment.capitalPendingAfter))
                        : null,
                      installment.lateFeeUnpaidAfter > 0
                        ? t.lateFeeLeft(money(installment.lateFeeUnpaidAfter))
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t.sameAsApi}</p>
        </>
      )}
    </section>
  );
}
