import type { PaymentListDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { formatInstant, formatPrice } from "../lib/format";
import { MESSAGES, PAYMENT_STATUS_LABELS, PAYMENT_STATUS_TONES } from "../messages";

export interface PaymentsSectionProps {
  /** `null` si el historial no se pudo cargar (la seccion falla sola, el resto de la pantalla sigue). */
  payments: PaymentListDto | null;
  timeZone: string;
}

const pageHref = (page: number): string =>
  page <= 1 ? ROUTES.panelSubscription : `${ROUTES.panelSubscription}?pagina=${String(page)}`;

/** Historial de pagos con su estado (aprobado, rechazado...). Vacio y error son estados de la seccion. */
export function PaymentsSection({ payments, timeZone }: PaymentsSectionProps) {
  const t = MESSAGES.payments;
  return (
    <section aria-labelledby="historial-pagos" className="space-y-3">
      <h2 id="historial-pagos" className="text-lg font-semibold">
        {t.heading}
      </h2>
      {payments === null ? (
        <Alert variant="error">{t.error}</Alert>
      ) : payments.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border bg-surface p-6 text-center text-sm text-muted-foreground">
          {t.empty}
        </p>
      ) : (
        <>
          <div className="stack-wrap bg-surface overflow-x-auto rounded-md border border-border">
            <table className="stack-table w-full min-w-[32rem] text-left text-sm">
              <caption className="sr-only">{t.caption}</caption>
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.date}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.amount}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.status}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.reference}
                  </th>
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
                  href={pageHref(payments.page - 1)}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  {t.previous}
                </Link>
              ) : null}
              <span>{t.pageOf(payments.page, payments.totalPages)}</span>
              {payments.page < payments.totalPages ? (
                <Link
                  href={pageHref(payments.page + 1)}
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
