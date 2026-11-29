import { z } from "zod";

/**
 * Códigos de error estables de la API (campo opcional `code` del sobre de error).
 * El HTTP status lo fija la API; el `code` permite al cliente distinguir casos con el mismo status
 * (p. ej. 403 `SUBSCRIPTION_BLOCKED` lleva a la pantalla de pago, D15 punto 5).
 *
 * `ALREADY_REVIEWED` (409, M2-01): el barrio ya no está pendiente (otro superadmin lo resolvió); el backoffice
 * refresca la bandeja en vez de mostrar un error genérico. `MERGE_CONFLICT` (409): fusión inválida (destino
 * pendiente, alias de otro barrio o de otra localidad); el `message` explica el motivo.
 *
 * Inventario (M3-01):
 * - `PUBLISH_VALIDATION_FAILED` (422): publicar una publicación incompleta; el sobre lleva `errors`
 *   (`{ field, message, code }` por cada dato faltante, de `validatePublishable`).
 * - `INVALID_TRANSITION` (409): la transición no existe en L02 (p. ej. `draft`→`paused`, `published`→`published`).
 * - `LISTING_CLOSED` (409): se intenta cualquier transición desde `closed` (D15 punto 2); se distingue de
 *   `INVALID_TRANSITION` para que el panel explique que hay que crear una publicación nueva.
 * Un agente que intenta cerrar o eliminar recibe 403 `FORBIDDEN` (D10); el recurso de otro tenant, 404.
 *
 * Sitio público (M4-01): `LISTING_GONE` (410) responde una publicación cerrada (vendida o alquilada, D1.3); una
 * pausada, borrador, sin traducción aprobada o de otro tenant responde 404 `NOT_FOUND` (no se distingue).
 *
 * Backoffice (M9-01, expand): `ACTIVATION_BLOCKED` (409) un tenant en `provisioning` no puede pasar a `active`
 * porque falta algo (dominio, pasos de `onboard`, checklist o smoke test); el sobre lleva `errors` con un
 * `{ field, message, code }` por cada bloqueo (de `checkTenantActivation`).
 *
 * `POST /utm-links` (409, expand): `SITE_DOMAIN_MISSING` el tenant no tiene dominio cargado; `SITE_NOT_PUBLISHED`
 * el sitio nunca se publicó; `LISTING_NOT_PUBLISHED` la publicación destino no está publicada; `LISTING_NOT_PUBLIC`
 * la publicación existe pero no se muestra en el sitio (p. ej. sin traducción aprobada).
 *
 * Checkout (M9, expand, 422): `PLAN_NOT_FOUND` el plan pedido no existe; `PLAN_NOT_SELLABLE` existe pero no se
 * vende (`Plan.isSellable`). Exportación de datos (409): `EXPORT_ALREADY_ACTIVE` ya hay un pedido en curso o listo
 * para el tenant; `EXPORT_DOWNLOAD_LIMIT_REACHED` el pedido ya se descargó `MAX_EXPORT_DOWNLOADS` veces.
 *
 * Reenvío de invitación (409, expand): `INVITATION_ALREADY_ACCEPTED` la invitación ya se aceptó; `INVITATION_EXPIRED` la
 * invitación venció (`expiresAt`). El panel ofrece invitar de nuevo.
 *
 * Cobro de configuración (D43.3, expand, 409): `SETUP_REQUIRED` el alta de la suscripción exige la configuración
 * `paid` o `waived`; el panel muestra el link de pago de la configuración (P8).
 *
 * Cambio pendiente (D43.5, expand, 409): `PENDING_CHANGE_EXISTS` ya hay un prorrateo o un cambio programado
 * pendiente; el panel pide cancelarlo antes de pedir otro («Hay un cambio pendiente; cancelalo primero»).
 *
 * Bonificación (D45, expand, 409): `SUBSCRIPTION_ACTIVE` el superadmin intentó marcar como bonificada a una inmobiliaria que
 * ya paga una suscripción (con `providerSubscriptionId`).
 *
 * Libro de la gestión (D47, GM1-01, expand): `IDEMPOTENCY_CONFLICT` (409) la misma `Idempotency-Key` llegó con otro
 * cuerpo; `CURRENCY_MISMATCH` (422) la moneda de la caja, del gasto o del movimiento no es la de la cuenta o el
 * contrato; `BACKDATE_NOT_ALLOWED` (422) fecha futura o más antigua que lo permitido; `ALREADY_REVERSED` (409) la
 * transacción ya tiene su reversa; `REVERSAL_NOT_ALLOWED` (409) una reversa no se revierte;
 * `INSUFFICIENT_THIRD_PARTY_FUNDS` (409) la caja o la cobertura de terceros no alcanza. El error interno de un
 * asiento desbalanceado (`LEDGER_UNBALANCED`) nunca llega al cliente: es un 500 genérico, por eso no está acá.
 * Revisión de seguridad de GM1 (expand, 422): `ACCOUNT_INACTIVE` la cuenta o la caja está inactiva (solo una reversa puede
 * moverla); `AMOUNT_LIMIT_EXCEEDED` el asiento haría pasar el acumulado de la moneda del tope de la gestión.
 * Personas, contratos y documentos de la gestión (D47, GM2-01, expand): `OWNERS_REQUIRED` (422) el inmueble no
 * tiene propietarios cargados; `OWNER_SHARES_INVALID` (422) los porcentajes no suman 10000 bp; `PERSON_DUPLICATE` (409)
 * ya existe una persona con ese documento (el sobre lleva `existingId`, ver `PersonDuplicateFailSchema`);
 * `LEASE_REGIME_MISMATCH` (422) el régimen no admite ese índice o esa periodicidad; `CONTRACT_OVERLAP` (409) otro
 * contrato activo ocupa el inmueble en esas fechas; `CASH_ACCOUNT_CUSTODY_INVALID` (422) la caja tiene una custodia
 * que no corresponde a la operación (el depósito en garantía entra a una caja de terceros); `DOCUMENT_TYPE_NOT_ALLOWED`
 * (422), `DOCUMENT_TOO_LARGE` (413) y `DOCUMENT_NOT_AVAILABLE` (409) los documentos; `STORAGE_NOT_CONFIGURED` (503) no
 * hay credenciales de R2 (solo fuera de test).
 * Cuotas, índices y ajustes de la gestión (D47, GM3-01, expand): `INSTALLMENT_HAS_PAYMENTS` (409) no se anula una cuota con
 * cobros imputados; `INDEX_MISSING` (409) falta un valor de la ventana del ajuste (no se inventa); `INDEX_CHANGED` (409) el
 * índice cambió entre la vista previa y la confirmación (se recalcula y se muestra de nuevo); `INDEX_VALUE_INVALID` (422)
 * valor de índice inválido (≤ 0, fecha de IPC que no es día 1, fuera de rango); `ADJUSTMENT_ORDER` (409) hay un ajuste
 * anterior sin resolver; `ADJUSTMENT_PERIOD_ISSUED` (409) la cuota de ese período ya se emitió (se anula antes, L22).
 * Cobranzas de la gestión (D47, GM4-01, expand): `PAYMENT_EXCEEDS_DEBT` (422) el cobro supera la deuda más los punitorios
 * (sin pagos adelantados, D48 O-3); `NOTHING_TO_ALLOCATE` (409) el contrato no tiene deuda a la fecha; `IN_ISSUED_SETTLEMENT`
 * (409) el cobro, el gasto o la parte está en una liquidación emitida o pagada y no se revierte hasta anularla (L22-06).
 * Gastos, liquidaciones y caja de la gestión (D47, GM5-01, expand): `EXPENSE_CUSTODY_MISMATCH` (422) el gasto se paga desde una caja
 * de custodia que no le corresponde (el de la inmobiliaria con caja de terceros, o el de un propietario o inquilino con caja
 * propia); `NOTHING_TO_LIQUIDATE` (422) no hay cobros ni gastos pendientes para liquidar al propietario a esa fecha;
 * `SETTLEMENT_ITEMS_TAKEN` (409) un ítem del borrador ya lo tomó otra liquidación; `SETTLEMENT_NOT_PAYABLE` (409) el saldo
 * `2.1` del propietario no cubre el neto de la liquidación.
 * Importación de la gestión (D47, GM6-01, expand): `IMPORT_FILE_TOO_LARGE` (413) el archivo supera los 5 MB o las 5.000
 * filas; `IMPORT_FILE_INVALID` (422) formato, columnas u hoja que no son las de la plantilla, o un `.xlsx` con fórmulas,
 * macros o vínculos externos; `IMPORT_DUPLICATE_FILE` (409) el mismo archivo (SHA-256) ya se confirmó; `IMPORT_HAS_ERRORS`
 * (409) se confirma con filas con error sin omitirlas; `IMPORT_EXPIRED` (409) la importación venció sin confirmarse.
 *
 * Regla de aislamiento: un recurso de otro tenant responde 404 `NOT_FOUND`, nunca 403 (D15 punto 3).
 * Por eso no existe un código "recurso de otro tenant".
 */
export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "ALREADY_REVIEWED",
  "MERGE_CONFLICT",
  "PUBLISH_VALIDATION_FAILED",
  "INVALID_TRANSITION",
  "LISTING_CLOSED",
  "LISTING_GONE",
  "PLAN_NOT_FOUND",
  "PLAN_NOT_SELLABLE",
  "EXPORT_ALREADY_ACTIVE",
  "EXPORT_DOWNLOAD_LIMIT_REACHED",
  "SITE_DOMAIN_MISSING",
  "LISTING_NOT_PUBLISHED",
  "SITE_NOT_PUBLISHED",
  "LISTING_NOT_PUBLIC",
  "ACTIVATION_BLOCKED",
  "INVITATION_ALREADY_ACCEPTED",
  "INVITATION_EXPIRED",
  "SETUP_REQUIRED",
  "PENDING_CHANGE_EXISTS",
  "SUBSCRIPTION_ACTIVE",
  "SUBSCRIPTION_BLOCKED",
  "FEATURE_NOT_AVAILABLE",
  "ACCOUNT_DISABLED",
  "RATE_LIMITED",
  "TWO_FACTOR_REQUIRED",
  "SERVICE_UNAVAILABLE",
  "IDEMPOTENCY_CONFLICT",
  "CURRENCY_MISMATCH",
  "BACKDATE_NOT_ALLOWED",
  "ALREADY_REVERSED",
  "REVERSAL_NOT_ALLOWED",
  "INSUFFICIENT_THIRD_PARTY_FUNDS",
  "ACCOUNT_INACTIVE",
  "AMOUNT_LIMIT_EXCEEDED",
  "OWNERS_REQUIRED",
  "OWNER_SHARES_INVALID",
  "PERSON_DUPLICATE",
  "LEASE_REGIME_MISMATCH",
  "CONTRACT_OVERLAP",
  "CASH_ACCOUNT_CUSTODY_INVALID",
  "DOCUMENT_TYPE_NOT_ALLOWED",
  "DOCUMENT_TOO_LARGE",
  "DOCUMENT_NOT_AVAILABLE",
  "STORAGE_NOT_CONFIGURED",
  "INSTALLMENT_HAS_PAYMENTS",
  "INDEX_MISSING",
  "INDEX_CHANGED",
  "INDEX_VALUE_INVALID",
  "ADJUSTMENT_ORDER",
  "ADJUSTMENT_PERIOD_ISSUED",
  "PAYMENT_EXCEEDS_DEBT",
  "NOTHING_TO_ALLOCATE",
  "IN_ISSUED_SETTLEMENT",
  "EXPENSE_CUSTODY_MISMATCH",
  "NOTHING_TO_LIQUIDATE",
  "SETTLEMENT_ITEMS_TAKEN",
  "SETTLEMENT_NOT_PAYABLE",
  "IMPORT_FILE_TOO_LARGE",
  "IMPORT_FILE_INVALID",
  "IMPORT_DUPLICATE_FILE",
  "IMPORT_HAS_ERRORS",
  "IMPORT_EXPIRED",
  "INTERNAL_ERROR",
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES, "El código de error no es válido");
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
