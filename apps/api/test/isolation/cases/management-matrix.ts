import { randomUUID } from "node:crypto";
import type { UserRole } from "@smartprop/shared";
import type { RouteMeta } from "../../../src/shared/http/route-registry.js";
import type { TenantKey } from "../../../test-utils/isolation-world.js";
import { MGMT } from "../../../test-utils/management-iso.js";
import type { SeedResult } from "../../../test-utils/seed.js";

/**
 * TABLAS DE LA MATRIZ DE RUTAS DE GESTION, compartidas por las suites de aislamiento (SEC-01, SEC-21, SEC-29, SEC-35): los roles que
 * el DISEÑO admite en cada ruta, las rutas del agente que dependen de `agentsCanCollect`, el recurso sembrado por modelo, la URL de
 * cada ruta con recursos de un tenant (o inexistentes) y el cuerpo valido de cada escritura. Se movieron aca desde
 * `management-people-leases.iso.test.ts` (GM6-09) sin cambiar su contenido: `management-all.iso.test.ts` las usa para garantizar que
 * NINGUNA ruta quede fuera. Una ruta nueva sin fila en `DESIGN_ROLES` hace fallar las dos suites.
 */

export type Role = Extract<UserRole, "owner" | "admin" | "agent">;
export const ROLES: readonly Role[] = ["owner", "admin", "agent"];

/** Id de un recurso de un tenant segun el modelo que la ruta declara en `resource` (un modelo sin fila aca hace fallar la suite). */
export function resourceId(seed: SeedResult, model: string, key: TenantKey): string {
  const t = seed[key];
  const ids: Record<string, string> = {
    Person: t.ownerPersonId,
    Property: t.propertyId,
    Contact: t.contactId,
    LeaseContract: t.contractId,
    Document: t.documentId,
    LedgerTransaction: t.ledgerTransactionId,
    // --- GM3-05 ---
    RentAdjustment: t.adjustmentId,
    // --- fin GM3-05 ---
    // --- GM3-06 ---
    Alert: t.alertId,
    // --- fin GM3-06 ---
    // --- GM3-11 ---
    Installment: t.draftInstallmentId,
    // --- fin GM3-11 ---
    // --- GM4-03 ---
    CashAccount: t.cashAccountId,
    // --- fin GM4-03 ---
    // --- GM4-05 ---
    LeasePayment: t.leasePaymentId,
    Receipt: t.receiptId,
    // --- fin GM4-05 ---
    // --- GM5-05 ---
    CashTransfer: t.cashTransferId,
    // --- fin GM5-05 ---
    // --- GM5-04 --- la liquidacion anulada que deja la siembra comun
    OwnerSettlement: t.ownerSettlementId,
    // --- fin GM5-04 ---
    // --- GM5-03 ---
    Expense: t.expenseId,
    // --- fin GM5-03 ---
    // --- GM6-03 ---
    ImportJob: t.importJobId,
    // --- fin GM6-03 ---
  };
  const id = ids[model];
  if (!id)
    throw new Error(`la suite no sabe sembrar un recurso de ${model}: agregalo a resourceId()`);
  return id;
}

/** URL de una ruta con los `:parametros` reemplazados por recursos del tenant `key` (`?ownerType&ownerId` en el listado de documentos). */
export function urlFor(
  seed: SeedResult,
  route: RouteMeta,
  key: TenantKey,
  missing = false,
): string {
  let url = route.path;
  for (const resource of route.resources) {
    const id = missing ? randomUUID() : resourceId(seed, resource.model, key);
    url = url.replace(`:${resource.param}`, id);
  }
  if (url.includes(":")) throw new Error(`parametro sin recurso declarado: ${route.path}`);
  if (route.path === `${MGMT}/documents`) {
    const owner = missing ? randomUUID() : seed[key].contractId;
    url += `?ownerType=lease_contract&ownerId=${owner}`;
  }
  // --- GM4-07 --- la cuenta corriente del propietario exige la moneda (si no, 422 antes de mirar el recurso)
  if (route.path === `${MGMT}/ledger/statements/owner/:personId`) url += "?currency=ARS";
  // --- fin GM4-07 ---
  // --- GM5-06 --- el libro diario exige un rango (si no, 422): uno que incluye los asientos de la siembra
  if (route.path === `${MGMT}/reports/ledger.csv`) url += "?from=2026-01-01&to=2026-12-31";
  // --- fin GM5-06 ---
  // --- GM5-04 --- lo pendiente de un propietario exige la moneda (si no, 422 antes de mirar el recurso)
  if (route.path === `${MGMT}/owners/:personId/pending`) url += "?currency=ARS";
  // --- fin GM5-04 ---
  return url;
}

/**
 * Cuerpo valido (por su forma) de cada ruta de escritura con `:id`, indexado por `METODO /ruta` sin el prefijo. El registro valida
 * el cuerpo ANTES de resolver el recurso: sin un cuerpo valido, un recurso ajeno respondería 422 y no 404.
 */
export const ROUTE_BODIES: Record<string, unknown> = {
  "PUT /people/:id": { name: "Nombre Cruzado" },
  "POST /people/:id/archive": undefined,
  "POST /people/:id/unarchive": undefined,
  "POST /people/from-contact/:contactId": { roles: ["lessee"] },
  "PUT /properties/:propertyId/owners": { owners: [{ personId: randomUUID(), shareBp: 10000 }] },
  "PUT /contracts/:id": { dueDay: 12 },
  "PUT /contracts/:id/owners": { owners: [{ personId: randomUUID(), shareBp: 10000 }] },
  "PUT /contracts/:id/guarantors": { guarantors: [] },
  "PUT /contracts/:id/line-templates": { lineTemplates: [] },
  "POST /contracts/:id/activate": {},
  "POST /contracts/:id/terminate": { terminatedOn: "2027-06-01", reason: "other" },
  "POST /contracts/:id/deposit/receive": {
    cashAccountId: randomUUID(),
    receivedOn: "2027-01-01",
  },
  "POST /contracts/:id/deposit/return": {
    cashAccountId: randomUUID(),
    returnedOn: "2027-01-01",
    toLesseeAmount: 1,
    toOwnersAmount: 0,
  },
  // --- GM3-05 ---
  "POST /adjustments/:id/apply": { manualAmount: 150000, note: "Acuerdo cruzado" },
  "POST /adjustments/:id/skip": { reason: "other" },
  // --- fin GM3-05 ---
  // --- GM3-11 --- cuotas: cuerpos validos por su forma (el registro valida antes de resolver el recurso)
  "PUT /installments/:id/lines": {
    lines: [{ kind: "rent", description: "Alquiler cruzado", amount: 100000 }],
  },
  "POST /installments/:id/issue": undefined,
  "POST /installments/:id/void": { reasonCode: "other" },
  // --- fin GM3-11 ---
  // --- GM4-03 --- cajas: un renombrado valido por su forma
  "PUT /cash-accounts/:id": { name: "Nombre Cruzado" },
  // --- fin GM4-03 ---
  // --- GM4-10a --- reversa de cobro: el motivo codificado valido por su forma
  "POST /payments/:id/reverse": { reasonCode: "entered_in_error" },
  // --- fin GM4-10a ---
  // --- GM5-05 --- reversa de traspaso: el motivo codificado valido por su forma
  "POST /cash/transfers/:id/reverse": { reasonCode: "entered_in_error" },
  // --- fin GM5-05 ---
  // --- GM5-04 --- liquidaciones: cuerpos validos por su forma (el registro valida antes de resolver el recurso)
  "PUT /settlements/:id/exclusions": { excluded: [] },
  "POST /settlements/:id/issue": undefined,
  "POST /settlements/:id/pay": { paidOn: "2026-11-11" },
  "POST /settlements/:id/void": undefined,
  "POST /settlements/:id/reverse-payment": { reasonCode: "entered_in_error" },
  "POST /settlements/:id/resend-email": undefined,
  // --- fin GM5-04 ---
  // --- GM5-03 --- gastos: cuerpos validos por su forma (pagar y anular)
  "POST /expenses/:id/pay": { cashAccountId: randomUUID(), paidOn: "2027-01-01" },
  "POST /expenses/:id/void": { reasonCode: "entered_in_error" },
  // --- fin GM5-03 ---
};

// --- GM5-04 --- rutas que exigen `Idempotency-Key` (la sonda la manda: sin ella la ruta responde 422 antes de mirar el recurso)
export const IDEMPOTENT_ROUTES: ReadonlySet<string> = new Set([`POST ${MGMT}/settlements/:id/pay`]);
export const idempotencyHeader = (key: string): Record<string, string> =>
  IDEMPOTENT_ROUTES.has(key) ? { "Idempotency-Key": "iso-gm5-04-matrix-key" } : {};
// --- fin GM5-04 ---

/**
 * MATRIZ DE PERMISOS (SEC-29) · roles que el DISEÑO admite en cada ruta de gestion: `docs/arquitectura.md` «Gestion» (tablas de
 * rutas) y «Permisos por rol». Se escribe a mano a proposito: es la fuente que se compara con el codigo, no una copia suya.
 * La suite se GENERA del registro REAL de rutas: una ruta sin fila aca (o una fila sin ruta) hace fallar la suite.
 */
const O: Role = "owner";
const A: Role = "admin";
const G: Role = "agent";
export const DESIGN_ROLES: Record<string, readonly Role[]> = {
  // Ajustes (GM1-04)
  [`GET ${MGMT}/settings`]: [O, A],
  [`PUT ${MGMT}/settings`]: [O],
  // Libro (GM1-05): ni el agente ni nadie escribe; lectura para O y A
  [`GET ${MGMT}/ledger/transactions`]: [O, A],
  [`GET ${MGMT}/ledger/transactions/:id`]: [O, A],
  [`GET ${MGMT}/ledger/trial-balance`]: [O, A],
  // Personas y titulares (GM2-04)
  [`GET ${MGMT}/people`]: [O, A, G],
  [`POST ${MGMT}/people`]: [O, A, G],
  [`POST ${MGMT}/people/from-contact/:contactId`]: [O, A],
  [`GET ${MGMT}/people/:id`]: [O, A, G],
  [`PUT ${MGMT}/people/:id`]: [O, A, G],
  [`POST ${MGMT}/people/:id/archive`]: [O, A],
  [`POST ${MGMT}/people/:id/unarchive`]: [O, A],
  [`GET ${MGMT}/properties/managed`]: [O, A, G],
  [`GET ${MGMT}/properties/:propertyId/owners`]: [O, A, G],
  [`PUT ${MGMT}/properties/:propertyId/owners`]: [O, A],
  // Contratos (GM2-05)
  [`GET ${MGMT}/contracts`]: [O, A, G],
  [`POST ${MGMT}/contracts`]: [O, A, G],
  [`GET ${MGMT}/contracts/:id`]: [O, A, G],
  [`PUT ${MGMT}/contracts/:id`]: [O, A, G],
  [`DELETE ${MGMT}/contracts/:id`]: [O, A],
  [`PUT ${MGMT}/contracts/:id/owners`]: [O, A, G],
  [`PUT ${MGMT}/contracts/:id/guarantors`]: [O, A, G],
  [`PUT ${MGMT}/contracts/:id/line-templates`]: [O, A, G],
  [`POST ${MGMT}/contracts/:id/activate`]: [O, A],
  [`POST ${MGMT}/contracts/:id/terminate`]: [O, A],
  [`POST ${MGMT}/contracts/:id/deposit/receive`]: [O, A],
  [`POST ${MGMT}/contracts/:id/deposit/return`]: [O, A],
  // Documentos (GM2-06): arquitectura «Documentos»: ver y subir los del contrato tambien el agente (sin `identity`; el servicio decide); borrar, O y A
  [`POST ${MGMT}/documents`]: [O, A, G],
  [`GET ${MGMT}/documents`]: [O, A, G],
  [`GET ${MGMT}/documents/:id/link`]: [O, A, G],
  [`DELETE ${MGMT}/documents/:id`]: [O, A],
  // --- GM3-05 --- Ajustes de alquiler: arquitectura «Indices y ajustes»; los ve y resuelve solo O y A
  [`GET ${MGMT}/adjustments`]: [O, A],
  [`GET ${MGMT}/adjustments/:id`]: [O, A],
  [`POST ${MGMT}/adjustments/:id/apply`]: [O, A],
  [`POST ${MGMT}/adjustments/:id/skip`]: [O, A],
  [`POST ${MGMT}/adjustments/:id/revert`]: [O, A],
  // --- fin GM3-05 ---
  // --- GM3-06 --- Alertas: arquitectura «Alertas, reportes, importacion y ajustes»; las ven y descartan solo O y A
  // --- GM6-03 --- Importacion: arquitectura «Alertas, reportes, importacion y ajustes»; solo O y A (L20-19: el agente, 403)
  [`GET ${MGMT}/imports/template`]: [O, A],
  [`POST ${MGMT}/imports`]: [O, A],
  [`GET ${MGMT}/imports/:id`]: [O, A],
  [`GET ${MGMT}/imports/:id/rows`]: [O, A],
  [`POST ${MGMT}/imports/:id/cancel`]: [O, A],
  // --- fin GM6-03 ---
  // --- GM6-04 --- confirmar y aplicar: solo O y A (L20-19: el agente, 403)
  [`POST ${MGMT}/imports/:id/confirm`]: [O, A],
  // --- fin GM6-04 ---
  [`GET ${MGMT}/alerts`]: [O, A],
  [`GET ${MGMT}/alerts/summary`]: [O, A],
  [`POST ${MGMT}/alerts/:id/dismiss`]: [O, A],
  // --- fin GM3-06 ---
  // --- GM3-11 --- Cuotas: arquitectura «Gestion» (tabla de rutas de `installments`): ver y editar lineas de un borrador, tambien el agente;
  // emitir y descartar, solo O y A.
  [`GET ${MGMT}/installments`]: [O, A, G],
  [`GET ${MGMT}/installments/:id`]: [O, A, G],
  [`PUT ${MGMT}/installments/:id/lines`]: [O, A, G],
  [`POST ${MGMT}/installments/:id/issue`]: [O, A],
  [`POST ${MGMT}/installments/:id/void`]: [O, A],
  // --- fin GM3-11 ---
  // --- GM4-03 --- Cajas y bancos: arquitectura «Caja y bancos, y libro»; solo O y A
  [`GET ${MGMT}/cash-accounts`]: [O, A, G],
  [`POST ${MGMT}/cash-accounts`]: [O, A],
  [`PUT ${MGMT}/cash-accounts/:id`]: [O, A],
  [`GET ${MGMT}/cash-accounts/:id/movements`]: [O, A],
  // --- fin GM4-03 ---
  // --- GM4-05 --- Recibos: O y A; el agente solo con `agentsCanCollect` (sin el, el servicio responde 403)
  [`GET ${MGMT}/payments/:id/receipt`]: [O, A, G],
  [`GET ${MGMT}/receipts/:id/pdf`]: [O, A, G],
  // --- fin GM4-05 ---
  // --- GM4-10a --- Cobros: O y A; el agente solo con `agentsCanCollect`. La reversa (L22) es solo de O y A.
  [`POST ${MGMT}/payments`]: [O, A, G],
  [`GET ${MGMT}/payments`]: [O, A, G],
  [`GET ${MGMT}/payments/:id`]: [O, A, G],
  [`POST ${MGMT}/payments/:id/reverse`]: [O, A],
  // --- fin GM4-10a ---
  // --- GM4-06 --- Deuda del contrato: O y A; el agente solo con `agentsCanCollect` (sin el, el servicio responde 403)
  [`GET ${MGMT}/contracts/:id/debt`]: [O, A, G],
  // --- fin GM4-06 ---
  // --- GM4-07 --- Cuentas corrientes (arquitectura «Caja y bancos, y libro»): la del inquilino tambien la ve el agente; la del propietario, no
  [`GET ${MGMT}/ledger/statements/lessee/:contractId`]: [O, A],
  [`GET ${MGMT}/ledger/statements/owner/:personId`]: [O, A],
  // --- fin GM4-07 ---
  // --- GM5-05 --- Traspasos y cobertura (arquitectura «Caja y bancos, y libro»): O y A; el retiro de fondos propios (servicio) y revertir, solo O
  [`POST ${MGMT}/cash/transfers`]: [O, A],
  [`GET ${MGMT}/cash/transfers`]: [O, A],
  [`POST ${MGMT}/cash/transfers/:id/reverse`]: [O],
  [`GET ${MGMT}/cash/coverage`]: [O, A],
  // --- fin GM5-05 ---
  // --- GM5-06 --- Reportes (arquitectura «Gestion» §Reportes): O y A; el libro nunca es del agente (D48 O-53)
  [`GET ${MGMT}/reports/delinquency`]: [O, A],
  [`GET ${MGMT}/reports/active-contracts`]: [O, A],
  [`GET ${MGMT}/reports/ledger.csv`]: [O, A],
  // --- fin GM5-06 ---
  // --- GM5-04 --- Liquidaciones a propietarios (arquitectura «Liquidaciones»): solo O y A; revertir el pago de una liquidacion, solo O
  [`GET ${MGMT}/owners/:personId/pending`]: [O, A],
  [`GET ${MGMT}/settlements`]: [O, A],
  [`POST ${MGMT}/settlements`]: [O, A],
  [`GET ${MGMT}/settlements/:id`]: [O, A],
  [`PUT ${MGMT}/settlements/:id/exclusions`]: [O, A],
  [`POST ${MGMT}/settlements/:id/issue`]: [O, A],
  [`POST ${MGMT}/settlements/:id/pay`]: [O, A],
  [`POST ${MGMT}/settlements/:id/void`]: [O, A],
  [`POST ${MGMT}/settlements/:id/reverse-payment`]: [O],
  [`POST ${MGMT}/settlements/:id/resend-email`]: [O, A],
  [`GET ${MGMT}/settlements/:id/pdf`]: [O, A],
  // --- fin GM5-04 ---
  // --- GM5-03 --- Gastos (arquitectura «Gestion», «Gastos» y «Permisos por rol»): solo O y A; el agente recibe 403 (L19-18)
  [`GET ${MGMT}/expenses`]: [O, A],
  [`POST ${MGMT}/expenses`]: [O, A],
  [`GET ${MGMT}/expenses/:id`]: [O, A],
  [`POST ${MGMT}/expenses/:id/pay`]: [O, A],
  [`POST ${MGMT}/expenses/:id/void`]: [O, A],
  // --- fin GM5-03 ---
  // --- GM6-06 --- Resumen (arquitectura «Alertas, reportes, importacion y ajustes del modulo»): solo O y A; el agente recibe 403
  [`GET ${MGMT}/overview`]: [O, A],
  // --- fin GM6-06 ---
};

/** Rutas que el agente usa solo si el dueño activo `agentsCanCollect` (D48 O-46/O-47; sin el, 403 sin mirar el recurso). */
export const AGENT_COLLECT_ROUTES: readonly string[] = [
  // --- GM4-05 ---
  `GET ${MGMT}/payments/:id/receipt`,
  `GET ${MGMT}/receipts/:id/pdf`,
  // --- fin GM4-05 ---
  // --- GM4-03b ---
  `GET ${MGMT}/cash-accounts`,
  // --- fin GM4-03b ---
  // --- GM4-10a --- `POST /payments` no esta aqui: exige `Idempotency-Key` y esta sonda no manda cabeceras (422 antes del 403);
  // su 403 sin `agentsCanCollect` se prueba aparte, con la cabecera, en el `it` de GM4-10a de mas abajo.
  `GET ${MGMT}/payments`,
  `GET ${MGMT}/payments/:id`,
  // --- fin GM4-10a ---
  // --- GM4-06 ---
  `GET ${MGMT}/contracts/:id/debt`,
  // --- fin GM4-06 ---
];

/** Cuerpo invalido (nada se crea ni se cambia) para la sonda de una ruta con cuerpo; solo importa que pase del rol al validador. */
export function probeBody(key: string, route: RouteMeta): unknown {
  if (route.path.includes(":"))
    return ROUTE_BODIES[key.replace(`${MGMT}`, "").replace("/api/v1", "")] ?? {};
  if (key.includes("/settings")) return { receiptPointOfSale: -1 };
  return {};
}
