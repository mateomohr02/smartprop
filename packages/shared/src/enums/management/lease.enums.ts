import { z } from "zod";

/**
 * Estado de un contrato de locación (`LeaseContract.status`, modelo-datos §8.3.3):
 * `draft → active → ended | terminated`. `active` solo desde `draft`; `ended` lo fija el job al pasar
 * `endDate` (o el usuario al finalizar); `terminated` es la rescisión. No vuelve atrás.
 */
export const LEASE_STATUSES = ["draft", "active", "ended", "terminated"] as const;
export const LeaseStatusSchema = z.enum(LEASE_STATUSES, "El estado del contrato no es válido");
export type LeaseStatus = z.infer<typeof LeaseStatusSchema>;

/**
 * Régimen legal del contrato (D47.7): condiciona el índice y la periodicidad del ajuste. Las reglas viven en
 * `LEASE_REGIME_RULES` (a validar por un abogado; D48 O-17).
 */
export const LEASE_REGIMES = ["law27551", "law27737", "dnu70_2023"] as const;
export const LeaseRegimeSchema = z.enum(LEASE_REGIMES, "El régimen del contrato no es válido");
export type LeaseRegime = z.infer<typeof LeaseRegimeSchema>;

/** Índice de ajuste del alquiler: `icl`, `ipc` o `none` (monto fijo, sin ajustes). */
export const LEASE_INDEX_TYPES = ["icl", "ipc", "none"] as const;
export const LeaseIndexTypeSchema = z.enum(
  LEASE_INDEX_TYPES,
  "El índice de ajuste del contrato no es válido",
);
export type LeaseIndexType = z.infer<typeof LeaseIndexTypeSchema>;

/** A quién se asignan los punitorios del contrato (D47.6): al propietario o a la inmobiliaria. */
export const LATE_FEE_DESTINATIONS = ["owner", "agency"] as const;
export const LateFeeDestinationSchema = z.enum(
  LATE_FEE_DESTINATIONS,
  "El destino de los punitorios no es válido",
);
export type LateFeeDestination = z.infer<typeof LateFeeDestinationSchema>;

/**
 * Base de los honorarios de administración (`LeaseContract.adminFeeBase`): `rent` (solo lo imputado a líneas de
 * alquiler, neto de descuentos) u `owner_collected` (todo lo imputado a líneas que se acreditan al propietario;
 * nunca punitorios).
 */
export const FEE_BASES = ["rent", "owner_collected"] as const;
export const FeeBaseSchema = z.enum(FEE_BASES, "La base de los honorarios no es válida");
export type FeeBase = z.infer<typeof FeeBaseSchema>;

/** Estado del depósito en garantía: sin depósito, pendiente de recibir, recibido y devuelto. */
export const DEPOSIT_STATUSES = ["none", "pending", "held", "returned"] as const;
export const DepositStatusSchema = z.enum(DEPOSIT_STATUSES, "El estado del depósito no es válido");
export type DepositStatus = z.infer<typeof DepositStatusSchema>;

/** Motivo de rescisión de un contrato (`LeaseContract.terminationReason`). */
export const TERMINATION_REASONS = [
  "mutual_agreement",
  "lessee_request",
  "lessor_request",
  "breach",
  "other",
] as const;
export const TerminationReasonSchema = z.enum(
  TERMINATION_REASONS,
  "El motivo de rescisión no es válido",
);
export type TerminationReason = z.infer<typeof TerminationReasonSchema>;

/**
 * Tipo de un cargo programado del contrato (`ContractLineTemplate.kind`): expensas, servicios, otro cargo o
 * descuento. Es el subconjunto de los tipos de línea de una cuota que **no** es el alquiler (la línea `rent` la
 * genera el contrato). Todas las líneas se acreditan al propietario (D48 O-5).
 */
export const CONTRACT_LINE_KINDS = ["expenses", "utilities", "charge", "discount"] as const;
export const ContractLineKindSchema = z.enum(CONTRACT_LINE_KINDS, "El tipo de cargo no es válido");
export type ContractLineKind = z.infer<typeof ContractLineKindSchema>;
