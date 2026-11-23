import type { ColumnSpec } from "@/components/ui/table-controls";
import { LISTING_OPERATIONS } from "@smartprop/shared";
import { OPERATION_LABELS } from "@/modules/property/messages";
import { MESSAGES } from "../messages";

/** D40: columnas de "lo que buscan y no tenés" con orden y filtro; el resto (tipo, zona, dormitorios, precio) no está en la lista blanca. */
export function unmetColumns(): ColumnSpec[] {
  const c = MESSAGES.report.unmetColumns;
  return [
    {
      name: "operation",
      label: c.operation,
      options: LISTING_OPERATIONS.map((value) => ({ value, label: OPERATION_LABELS[value] })),
    },
    { name: "searches", label: c.searches },
    { name: "zeroResults", label: c.zero },
  ];
}
