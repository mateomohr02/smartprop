import type { ChargeListDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatPrice } from "@/modules/billing/lib/format";
import {
  CHARGES,
  CHARGE_KIND_LABELS,
  CHARGE_STATUS_LABELS,
  CHARGE_STATUS_TONES,
  VARIANT_LABELS,
} from "../charges-messages";
import { formatDateTime } from "../lib/datetime";

export interface TenantChargesProps {
  /** `null` si la lista no se pudo cargar: la seccion falla sola. */
  charges: ChargeListDto | null;
  timeZone: string;
}

/**
 * Cobros de la inmobiliaria (B1): tipo, estado, monto, variante, vencimiento y fecha de pago. Solo lectura: no muestra
 * links de pago (el link se ve al generarlo) ni datos de personas. Los montos son enteros en la unidad minima.
 */
export function TenantCharges({ charges, timeZone }: TenantChargesProps) {
  const t = CHARGES.list;
  return (
    <section aria-labelledby="charges-title" className="space-y-3 card p-4">
      <h2 id="charges-title" className="text-base font-semibold">
        {t.title}
      </h2>
      {charges === null ? (
        <Alert variant="error">{t.error}</Alert>
      ) : charges.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t.kind}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t.status}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t.amount}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t.variant}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t.expires}
                </th>
                <th scope="col" className="py-2 font-medium">
                  {t.paid}
                </th>
              </tr>
            </thead>
            <tbody>
              {charges.items.map((charge) => (
                <tr key={charge.id} className="border-t border-border">
                  <td className="py-2 pr-3">{CHARGE_KIND_LABELS[charge.kind]}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={CHARGE_STATUS_TONES[charge.status]}>
                      {CHARGE_STATUS_LABELS[charge.status]}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3">
                    {formatPrice({ amount: charge.amount, currency: charge.currency })}
                  </td>
                  <td className="py-2 pr-3">
                    {charge.priceVariant ? VARIANT_LABELS[charge.priceVariant] : t.none}
                  </td>
                  <td className="py-2 pr-3">
                    {charge.expiresAt ? formatDateTime(charge.expiresAt, timeZone) : t.none}
                  </td>
                  <td className="py-2">
                    {charge.paidAt ? formatDateTime(charge.paidAt, timeZone) : t.none}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
