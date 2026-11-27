import {
  AdminTenantFeaturesDtoSchema,
  ApiFailSchema,
  type AdminTenantFeaturesDto,
} from "@smartprop/shared";
import { expect } from "../../fixtures";
import { envelope, type Api, type ApiResult } from "../../support/api";
import type { TestDb } from "../../support/db";

/**
 * Ayudas de E2E-14 (gestion inmobiliaria v1, D47, GM1-06): habilitar y restaurar la feature `management` por el backoffice
 * REAL (`PUT /api/v1/admin/tenants/:id/features`, el mismo que usa B1), y comprobar el 403 `FEATURE_NOT_AVAILABLE` y el
 * balance de comprobacion del libro. Todo por la API: el hito GM1 no tiene pantallas.
 */
export const MANAGEMENT_BASE = "/api/v1/management";
export const SETTINGS_PATH = `${MANAGEMENT_BASE}/settings`;
export const TRIAL_BALANCE_PATH = `${MANAGEMENT_BASE}/ledger/trial-balance`;
export const TRANSACTIONS_PATH = `${MANAGEMENT_BASE}/ledger/transactions`;

/** Rutas de gestion de lectura que usa la prueba de «feature apagada» (SEC-35: cualquier ruta de `/management/*`). */
export const GATED_READ_PATHS = [SETTINGS_PATH, TRIAL_BALANCE_PATH, TRANSACTIONS_PATH] as const;

const NIL_UUID = "00000000-0000-4000-8000-000000000000";

/**
 * Intentos de ESCRIBIR el libro por HTTP. El libro es inmutable y solo lo escriben las operaciones de negocio (SEC-22,
 * arquitectura «Gestion»): ninguna de estas rutas existe.
 */
export const LEDGER_WRITE_ATTEMPTS: ReadonlyArray<{
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
}> = [
  { method: "POST", path: `${MANAGEMENT_BASE}/ledger/transactions` },
  { method: "POST", path: `${MANAGEMENT_BASE}/ledger/entries` },
  { method: "POST", path: `${MANAGEMENT_BASE}/ledger/transactions/${NIL_UUID}/entries` },
  { method: "POST", path: `${MANAGEMENT_BASE}/ledger/transactions/${NIL_UUID}/reverse` },
  { method: "PUT", path: `${MANAGEMENT_BASE}/ledger/transactions/${NIL_UUID}` },
  { method: "PATCH", path: `${MANAGEMENT_BASE}/ledger/transactions/${NIL_UUID}` },
  { method: "DELETE", path: `${MANAGEMENT_BASE}/ledger/transactions/${NIL_UUID}` },
  { method: "PUT", path: `${MANAGEMENT_BASE}/ledger/trial-balance` },
  { method: "POST", path: `${MANAGEMENT_BASE}/ledger/trial-balance` },
  { method: "DELETE", path: `${MANAGEMENT_BASE}/ledger/accounts/${NIL_UUID}` },
];

/** 403 `FEATURE_NOT_AVAILABLE` con el contrato de error de `@smartprop/shared`. */
export function expectFeatureNotAvailable(result: ApiResult, label: string): void {
  expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(403);
  expect(ApiFailSchema.safeParse(result.body).success, label).toBe(true);
  expect(envelope(result).code, label).toBe("FEATURE_NOT_AVAILABLE");
}

export async function tenantFeatures(
  api: Api,
  adminToken: string,
  tenantId: string,
): Promise<AdminTenantFeaturesDto> {
  const result = await api.get(`/api/v1/admin/tenants/${tenantId}/features`, {
    token: adminToken,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return AdminTenantFeaturesDtoSchema.parse(envelope(result).data);
}

/** `PUT` de las filas manuales del tenant (reemplaza TODAS las que tenia: se arma sobre las existentes). */
async function putOverrides(
  api: Api,
  adminToken: string,
  tenantId: string,
  overrides: AdminTenantFeaturesDto["overrides"],
): Promise<ApiResult> {
  return api.put(`/api/v1/admin/tenants/${tenantId}/features`, {
    token: adminToken,
    data: {
      features: overrides.map((row) => ({
        featureKey: row.featureKey,
        enabled: row.enabled,
        source: row.source,
        config: row.config,
      })),
    },
  });
}

/** El superadmin habilita `management` como addon del tenant, conservando las otras filas manuales. Devuelve las previas. */
export async function enableManagement(
  api: Api,
  adminToken: string,
  tenantId: string,
): Promise<AdminTenantFeaturesDto["overrides"]> {
  const before = await tenantFeatures(api, adminToken, tenantId);
  expect(before.effective, "el plan del tenant no debe traer `management` de base").not.toContain(
    "management",
  );
  const kept = before.overrides.filter((row) => row.featureKey !== "management");
  const result = await putOverrides(api, adminToken, tenantId, [
    ...kept,
    { featureKey: "management", enabled: true, source: "addon", config: {} },
  ]);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const after = await tenantFeatures(api, adminToken, tenantId);
  expect(after.effective).toContain("management");
  return before.overrides;
}

/** Deja las filas manuales del tenant como estaban antes de la prueba. */
export async function restoreOverrides(
  api: Api,
  adminToken: string,
  tenantId: string,
  previous: AdminTenantFeaturesDto["overrides"],
): Promise<void> {
  const result = await putOverrides(api, adminToken, tenantId, previous);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

/** Cantidad de asientos y movimientos del libro de un tenant (lectura con el rol `migrator` de la prueba). */
export async function ledgerCounts(
  db: TestDb,
  tenantId: string,
): Promise<{ transactions: number; entries: number }> {
  return {
    transactions: await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [
      tenantId,
    ]),
    entries: await db.count(`SELECT 1 FROM "LedgerEntry" WHERE "tenantId" = $1`, [tenantId]),
  };
}
