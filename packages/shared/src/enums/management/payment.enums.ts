import { z } from "zod";

/**
 * Medio de un cobro de alquiler (`LeasePayment.method`, modelo-datos §8.3.6). `cash` exige una caja de efectivo
 * (`CashAccount.kind = cash`, L17-22).
 */
export const PAYMENT_METHODS = ["cash", "bank_transfer", "check", "other"] as const;
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS, "El medio de pago no es válido");
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

/**
 * Estado de un cobro de alquiler (`LeasePayment.status`). Se llama `LEASE_PAYMENT_STATUSES` para no colisionar con
 * `PAYMENT_STATUSES` (los pagos de la suscripción de la inmobiliaria con SmartProp, M8). `posted → reversed`; un
 * cobro revertido no vuelve atrás: se carga uno nuevo (L22).
 */
export const LEASE_PAYMENT_STATUSES = ["posted", "reversed"] as const;
export const LeasePaymentStatusSchema = z.enum(
  LEASE_PAYMENT_STATUSES,
  "El estado del cobro no es válido",
);
export type LeasePaymentStatus = z.infer<typeof LeasePaymentStatusSchema>;

/** A qué se imputó una parte de un cobro (`PaymentAllocation.kind`): una línea de la cuota o los punitorios. */
export const PAYMENT_ALLOCATION_KINDS = ["line", "late_fee"] as const;
export const PaymentAllocationKindSchema = z.enum(
  PAYMENT_ALLOCATION_KINDS,
  "El tipo de imputación no es válido",
);
export type PaymentAllocationKind = z.infer<typeof PaymentAllocationKindSchema>;

/**
 * Tipo de una parte por propietario (`PaymentOwnerShare.kind`): `collection` (lo que le corresponde de un cobro) o
 * `reversal` (la parte negativa que revierte un cobro ya liquidado, L22-07).
 */
export const OWNER_SHARE_KINDS = ["collection", "reversal"] as const;
export const OwnerShareKindSchema = z.enum(OWNER_SHARE_KINDS, "El tipo de parte no es válido");
export type OwnerShareKind = z.infer<typeof OwnerShareKindSchema>;
