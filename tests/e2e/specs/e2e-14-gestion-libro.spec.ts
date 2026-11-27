import { ManagementSettingsDtoSchema, TrialBalanceDtoSchema } from "@smartprop/shared";
import { expect, test } from "../fixtures";
import {
  enableManagement,
  expectFeatureNotAvailable,
  GATED_READ_PATHS,
  LEDGER_WRITE_ATTEMPTS,
  ledgerCounts,
  restoreOverrides,
  SETTINGS_PATH,
  TRIAL_BALANCE_PATH,
  TRANSACTIONS_PATH,
} from "../helpers/management";
import type { AdminTenantFeaturesDto } from "@smartprop/shared";
import { envelope } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";

/**
 * E2E-14a · D47 · GM1-06 · L22-16 (rama de la feature) · SEC-35 · SEC-22 (parte HTTP): gestion inmobiliaria v1, hito del libro.
 * Por la API real (Postgres real con RLS y dos inmobiliarias, A y B; B NO debe cambiar nunca).
 *
 * Ramas (todas con el tenant B como espectador, ver «Huella de B» mas abajo):
 *  1. Feature apagada: cualquier ruta de `/management/*` responde 403 `FEATURE_NOT_AVAILABLE` (owner y admin de A, y owner de B). El agent recibe 403 `FORBIDDEN`: el rol se resuelve antes que la feature (cadena de L01).
 *  2. El superadmin habilita `management` para A por el backoffice real (`PUT /admin/tenants/:id/features`, source `addon`): A
 *     pasa a 200; B sigue en 403 (la feature es por tenant).
 *  3. A con la feature: balance de comprobacion vacio y balanceado; `GET /settings` crea la fila con los valores por defecto;
 *     `PUT /settings` como `owner` funciona y como `agent` da 403 `FORBIDDEN` (la edicion es solo del owner).
 *  4. Ningun endpoint de gestion crea ni modifica asientos: `POST/PUT/PATCH/DELETE` sobre `/ledger/...` dan 404 y el libro de A
 *     queda sin un solo asiento. «Una transaccion desbalanceada no se puede confirmar» NO tiene endpoint (ningun endpoint crea
 *     asientos): lo que lo prueba a nivel base (trigger diferido, SEC-23) esta en integracion
 *     (`apps/api/test/**\/management-ledger-schema.int.test.ts`); aca se prueba que no existe ninguna ruta de escritura.
 *  5. Al volver a apagar la feature (restauracion), A vuelve a 403.
 *
 * Huella de B: B no cambia en usuarios, invitaciones, tokens de recuperacion, outbox ni auditoria, ni en su libro. A SI cambia
 * (su outbox y su auditoria: el cambio de features encola la revalidacion del sitio y audita), por eso A no se compara.
 *
 * Serial; corre en el proyecto `gestion` (al final, solo): cambia las features de A y las restaura.
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

let previousOverrides: AdminTenantFeaturesDto["overrides"] | null = null;

test.afterAll(async ({ api, world }) => {
  // Pase lo que pase, A queda con las filas manuales que tenia (otras pruebas suponen que A no tiene `management`).
  if (previousOverrides === null) return;
  const adminToken = await adminLogin(api, world, "gestion");
  await restoreOverrides(api, adminToken, world.tenants.A.id, previousOverrides);
});

test("E2E-14 · feature apagada: toda ruta de gestion da 403 FEATURE_NOT_AVAILABLE en A y en B (SEC-35)", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await db.fingerprint(B.id);

  const tokens = {
    "owner de A": await loginAs(api, world, A.owner),
    "admin de A": await loginAs(api, world, A.admin!),
    "owner de B": await loginAs(api, world, B.owner),
  };
  for (const [who, token] of Object.entries(tokens)) {
    for (const path of GATED_READ_PATHS) {
      expectFeatureNotAvailable(await api.get(path, { token }), `${who} GET ${path}`);
    }
  }
  // El agent no llega a la compuerta de la feature: la cadena de L01 resuelve el rol antes (`restrictTo` -> `requireFeature`), y la
  // lectura de gestion es de owner y admin. Es 403 igual, con otro codigo, y no filtra si la feature esta o no.
  expectFail(
    await api.get(SETTINGS_PATH, { token: await loginAs(api, world, A.agent!) }),
    403,
    "FORBIDDEN",
  );
  // La edicion tambien pasa por la compuerta de la feature (la cadena es la misma para toda ruta de gestion).
  expectFeatureNotAvailable(
    await api.put(SETTINGS_PATH, { token: tokens["owner de A"], data: { receiptPointOfSale: 2 } }),
    "owner de A PUT /settings",
  );

  // Sin efectos: no se creo la fila de ajustes ni cuentas ni asientos.
  expect(await db.count(`SELECT 1 FROM "ManagementSettings" WHERE "tenantId" = $1`, [A.id])).toBe(
    0,
  );
  expect(await ledgerCounts(db, A.id)).toEqual({ transactions: 0, entries: 0 });
  expect(await db.fingerprint(B.id)).toBe(bBefore);
});

test("E2E-14 · el superadmin habilita `management` para A: A da 200, B sigue en 403", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await db.fingerprint(B.id);
  const ownerA = await loginAs(api, world, A.owner);
  const ownerB = await loginAs(api, world, B.owner);

  // Un usuario del panel no puede cambiar features: es del backoffice.
  expectFail(
    await api.put(`/api/v1/admin/tenants/${A.id}/features`, {
      token: ownerA,
      data: { features: [{ featureKey: "management", enabled: true, source: "addon" }] },
    }),
    403,
  );
  expectFeatureNotAvailable(
    await api.get(SETTINGS_PATH, { token: ownerA }),
    "A antes de habilitar",
  );

  const adminToken = await adminLogin(api, world, "gestion");
  previousOverrides = await enableManagement(api, adminToken, A.id);

  const settings = await api.get(SETTINGS_PATH, { token: ownerA });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);
  const trial = await api.get(TRIAL_BALANCE_PATH, { token: ownerA });
  expect(trial.status, JSON.stringify(trial.body)).toBe(200);
  expect((await api.get(TRANSACTIONS_PATH, { token: ownerA })).status).toBe(200);

  // B no se entera: la feature es por tenant.
  for (const path of GATED_READ_PATHS) {
    expectFeatureNotAvailable(await api.get(path, { token: ownerB }), `B GET ${path}`);
  }
  expect(await db.fingerprint(B.id)).toBe(bBefore);
});

test("E2E-14 · A con la feature: balance de comprobacion vacio y balanceado; ajustes: el owner edita y el agent recibe 403", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await db.fingerprint(B.id);
  const ownerA = await loginAs(api, world, A.owner);
  const adminA = await loginAs(api, world, A.admin!);
  const agentA = await loginAs(api, world, A.agent!);

  // Balance de comprobacion (contrato de `packages/shared`): sin asientos, todo en cero y balanceado en cada moneda.
  const trial = await api.get(TRIAL_BALANCE_PATH, { token: ownerA });
  expect(trial.status, JSON.stringify(trial.body)).toBe(200);
  const balance = TrialBalanceDtoSchema.parse(envelope(trial).data);
  for (const currency of balance.currencies) {
    expect(currency.balanced, `balanceado en ${currency.currency}`).toBe(true);
    expect(currency.totalDebitBalance).toBe(0);
    expect(currency.totalCreditBalance).toBe(0);
    for (const row of currency.rows) {
      expect(row.debitTotal + row.creditTotal, `cuenta ${row.account.code} sin movimientos`).toBe(
        0,
      );
    }
  }
  expect(await ledgerCounts(db, A.id)).toEqual({ transactions: 0, entries: 0 });
  // El admin tambien lee el libro; el agent no (lectura de owner y admin).
  expect((await api.get(TRIAL_BALANCE_PATH, { token: adminA })).status).toBe(200);
  expectFail(await api.get(TRIAL_BALANCE_PATH, { token: agentA }), 403, "FORBIDDEN");

  // Ajustes: valores por defecto de la primera lectura.
  const first = await api.get(SETTINGS_PATH, { token: ownerA });
  expect(first.status).toBe(200);
  const defaults = ManagementSettingsDtoSchema.parse(envelope(first).data);
  expect(defaults).toMatchObject({
    receiptPointOfSale: 1,
    agentsCanCollect: false,
    alertDigestEnabled: true,
    alertsLastRunOn: null,
    adjustmentsLastRunOn: null,
  });
  expect(JSON.stringify(envelope(first).data)).not.toContain("tenantId");

  // El owner edita (parcial); el agent no puede, y no cambia nada.
  const edited = await api.put(SETTINGS_PATH, {
    token: ownerA,
    data: { receiptPointOfSale: 7, agentsCanCollect: true },
  });
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  expect(ManagementSettingsDtoSchema.parse(envelope(edited).data)).toMatchObject({
    receiptPointOfSale: 7,
    agentsCanCollect: true,
    unsettledOwnerAlertDays: defaults.unsettledOwnerAlertDays,
  });
  expectFail(
    await api.put(SETTINGS_PATH, { token: agentA, data: { receiptPointOfSale: 99 } }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await api.put(SETTINGS_PATH, { token: adminA, data: { receiptPointOfSale: 99 } }),
    403,
    "FORBIDDEN",
  );
  const reread = await api.get(SETTINGS_PATH, { token: ownerA });
  expect(ManagementSettingsDtoSchema.parse(envelope(reread).data).receiptPointOfSale).toBe(7);
  // Validacion por campo (schema compartido): fuera de rango, 422 y sin cambios.
  expectFail(
    await api.put(SETTINGS_PATH, { token: ownerA, data: { receiptPointOfSale: 10_000 } }),
    422,
  );

  // Aislamiento: la edicion de A no tocó ni a B (que ni siquiera tiene la fila).
  expect(await db.count(`SELECT 1 FROM "ManagementSettings" WHERE "tenantId" = $1`, [B.id])).toBe(
    0,
  );
  expect(await db.fingerprint(B.id)).toBe(bBefore);
});

test("E2E-14 · ningun endpoint de gestion crea ni modifica asientos: POST/PUT/PATCH/DELETE sobre /ledger dan 404 y el libro no cambia (SEC-22, SEC-23)", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const aLedger = await ledgerCounts(db, A.id);
  const bLedger = await ledgerCounts(db, B.id);
  const bBefore = await db.fingerprint(B.id);
  const ownerA = await loginAs(api, world, A.owner);

  // Una transaccion desbalanceada (debito sin credito) es el cuerpo mas tentador para un cliente: igual no hay ruta.
  const unbalanced = {
    kind: "adjustment",
    occurredOn: "2026-01-15",
    entries: [
      { accountId: "00000000-0000-4000-8000-000000000001", direction: "debit", amount: 100 },
    ],
  };
  for (const { method, path } of LEDGER_WRITE_ATTEMPTS) {
    const result = await api.call(method, path, { token: ownerA, data: unbalanced });
    expectFail(result, 404);
    expect(result.status, `${method} ${path} no debe existir`).toBe(404);
  }

  // Ni el libro ni el espectador cambiaron.
  expect(await ledgerCounts(db, A.id)).toEqual(aLedger);
  expect(await ledgerCounts(db, B.id)).toEqual(bLedger);
  expect(aLedger).toEqual({ transactions: 0, entries: 0 });
  expect(await db.fingerprint(B.id)).toBe(bBefore);

  // Los GET del libro siguen funcionando despues de los intentos de escritura.
  expect((await api.get(TRIAL_BALANCE_PATH, { token: ownerA })).status).toBe(200);
});

test("E2E-14 · al apagar la feature, A vuelve a 403 FEATURE_NOT_AVAILABLE y B no cambio", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  expect(previousOverrides, "la prueba que habilita la feature debe haber corrido").not.toBeNull();
  const bBefore = await db.fingerprint(B.id);
  const ownerA = await loginAs(api, world, A.owner);
  const adminToken = await adminLogin(api, world, "gestion");

  await restoreOverrides(api, adminToken, A.id, previousOverrides ?? []);
  previousOverrides = null;

  for (const path of GATED_READ_PATHS) {
    expectFeatureNotAvailable(await api.get(path, { token: ownerA }), `A apagada GET ${path}`);
  }
  expect(await db.fingerprint(B.id)).toBe(bBefore);
});
