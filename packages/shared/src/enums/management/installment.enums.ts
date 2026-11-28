import { z } from "zod";

/**
 * Estado de una cuota (`Installment.status`, modelo-datos §8.3.5): `draft` (sin efecto en el libro) → `issued`
 * (asiento A) → `partial` → `paid`; `void` (anulada con reversa). **«Vencida» no es un estado: se deduce**
 * (`issued` o `partial` con `dueDate` anterior a hoy en `Tenant.timezone`; `isInstallmentOverdue`).
 */
export const INSTALLMENT_STATUSES = ["draft", "issued", "partial", "paid", "void"] as const;
export const InstallmentStatusSchema = z.enum(
  INSTALLMENT_STATUSES,
  "El estado de la cuota no es válido",
);
export type InstallmentStatus = z.infer<typeof InstallmentStatusSchema>;

/**
 * Tipo de una línea de cuota (`InstallmentLine.kind`). El **orden del arreglo es el orden de las líneas** en la
 * cuota (y, por D48 O-9, el de imputación de un cobro): alquiler, expensas, servicios, cargos y descuentos. Los
 * cargos programados del contrato (`CONTRACT_LINE_KINDS`) son el subconjunto que no es `rent`.
 */
export const INSTALLMENT_LINE_KINDS = [
  "rent",
  "expenses",
  "utilities",
  "charge",
  "discount",
] as const;
export const InstallmentLineKindSchema = z.enum(
  INSTALLMENT_LINE_KINDS,
  "El tipo de línea de la cuota no es válido",
);
export type InstallmentLineKind = z.infer<typeof InstallmentLineKindSchema>;

/**
 * Por qué una cuota quedó en borrador (`Installment.reviewReason`): `partial_period` (primer o último mes
 * incompleto: sin prorrateo automático), `variable_amount` (hay una línea variable sin monto) o `negative_total`
 * (D48 O-37: el total dio negativo; la cuota no se emite ni se asienta hasta corregir las líneas).
 */
export const INSTALLMENT_REVIEW_REASONS = [
  "partial_period",
  "variable_amount",
  "negative_total",
] as const;
export const InstallmentReviewReasonSchema = z.enum(
  INSTALLMENT_REVIEW_REASONS,
  "El motivo de revisión de la cuota no es válido",
);
export type InstallmentReviewReason = z.infer<typeof InstallmentReviewReasonSchema>;
