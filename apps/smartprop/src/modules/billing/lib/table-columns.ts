import { PAYMENT_STATUSES } from "@smartprop/shared";
import type { ColumnSpec } from "@/components/ui/table-controls";
import { MESSAGES, PAYMENT_STATUS_LABELS } from "../messages";

/** D40: columnas del historial de pagos con orden y filtro (el monto no se ordena: la API no lo expone como columna). */
export const PAYMENT_HEADER_COLUMNS = ["createdAt", "status", "reference"] as const;
export const PAYMENT_EXTRA_COLUMNS = ["paidAt"] as const;

export function paymentColumns(): ColumnSpec[] {
  const t = MESSAGES.payments;
  return [
    { name: "createdAt", label: t.date },
    {
      name: "status",
      label: t.status,
      options: PAYMENT_STATUSES.map((value) => ({ value, label: PAYMENT_STATUS_LABELS[value] })),
    },
    { name: "reference", label: t.reference },
    { name: "paidAt", label: t.paidAt },
  ];
}
