import type { PaymentListDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ColumnHeader, TableToolbar } from "@/components/ui/table-controls";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { formatInstant, formatPrice } from "../lib/format";
import { PAYMENT_EXTRA_COLUMNS, paymentColumns } from "../lib/table-columns";
import { MESSAGES, PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES } from "../messages";

export interface PaymentsSectionProps {
  /** `null` si el historial no se pudo cargar (la seccion falla sola, el resto de la pantalla sigue). */
  payments: PaymentListDto | null;
  timeZone: string;
  /** D40: orden y filtros de la tabla en la URL (query canonica sin `?`); se conservan al paginar. */
  tableQs?: string;
}

const pageHref = (page: number, tableQs: string): string => {
  const query = [tableQs, page > 1 ? `pagina=${String(page)}` : ""].filter(Boolean).join("&");
  return query === "" ? ROUTES.panelSubscription : `${ROUTES.panelSubscription}?${query}`;
};

/** Historial de pagos con su estado (aprobado, rechazado...). Vacio y error son estados de la seccion. */
export function PaymentsSection({ payments, timeZone, tableQs = "" }: PaymentsSectionProps) {
  const t = MESSAGES.payments;
  const columns = paymentColumns();
  const spec = (name: string) => columns.find((c) => c.name === name)!;
  return (
    <section aria-labelledby="historial-pagos" className="space-y-3">
      <h2 id="historial-pagos" className="text-lg font-semibold">
        {t.heading}
      </h2>
      {payments === null ? (
        <Alert variant="error">{t.error}</Alert>
      ) : payments.items.length === 0 && tableQs === "" ? (
        <p className="card p-6 text-center text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <>
          <TableToolbar
            table="payment"
            columns={columns}
            extra={PAYMENT_EXTRA_COLUMNS}
            pageParam="pagina"
          />
          {payments.items.length === 0 ? (
            <p className="card p-6 text-center text-sm text-muted-foreground">{t.noResults}</p>
          ) : null}
          <div className="stack-wrap overflow-x-auto card">
            <table className="stack-table w-full min-w-[32rem] text-left text-sm">
              <caption className="sr-only">{t.caption}</caption>
              <thead className="text-muted-foreground">
                <tr>
                  <ColumnHeader table="payment" spec={spec("createdAt")} />
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.amount}
                  </th>
                  <ColumnHeader table="payment" spec={spec("status")} />
                  <ColumnHeader table="payment" spec={spec("reference")} />
                </tr>
              </thead>
              <tbody>
                {payments.items.map((payment) => (
                  <tr key={payment.id} className="border-t border-border">
                    <td data-label={t.date} className="px-3 py-2">
                      {formatInstant(payment.paidAt ?? payment.createdAt, timeZone)}
                    </td>
                    <td data-label={t.amount} className="px-3 py-2">
                      {formatPrice(payment.price)}
                    </td>
                    <td data-label={t.status} className="px-3 py-2">
                      <Badge tone={PAYMENT_STATUS_TONES[payment.status]}>
                        {PAYMENT_STATUS_LABELS[payment.status]}
                      </Badge>
                    </td>
                    <td
                      data-label={t.reference}
                      className="px-3 py-2 break-all text-muted-foreground"
                    >
                      {payment.reference}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {payments.totalPages > 1 ? (
            <nav
              aria-label="Paginación del historial de pagos"
              className="flex flex-wrap items-center gap-3 text-sm"
            >
              {payments.page > 1 ? (
                <Link
                  href={pageHref(payments.page - 1, tableQs)}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  {t.previous}
                </Link>
              ) : null}
              <span>{t.pageOf(payments.page, payments.totalPages)}</span>
              {payments.page < payments.totalPages ? (
                <Link
                  href={pageHref(payments.page + 1, tableQs)}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  {t.next}
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
