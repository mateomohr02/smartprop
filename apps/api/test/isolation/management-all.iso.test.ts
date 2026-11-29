import type { Model, ModelStatic } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY, tenantColumnTables } from "../../src/db/tenant-models.js";
import {
  MANAGEMENT_FEATURE,
  MANAGEMENT_AGENT_ROUTES,
  findUngatedManagementRoutes,
  listManagementRoutes,
} from "../../src/modules/management/management.registry.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import { FakeEmailSender } from "../../src/integrations/email/index.js";
import { listRoutes } from "../../src/shared/http/route-registry.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { createManagementEmailHandler } from "../../src/worker/handlers/management-email/index.js";
import { countRows, inContext, type RawContext } from "../../test-utils/db-context.js";
import {
  diffSnapshots,
  snapshotTenant,
  startIsolationWorld,
  type TenantKey,
} from "../../test-utils/isolation-world.js";
import {
  MGMT,
  bearer,
  bothSnapshots,
  expectUnchanged,
  otherTenant,
  send,
} from "../../test-utils/management-iso.js";
import { clearOutbox, insertJob, outboxRows } from "../../test-utils/outbox.js";
import { CRON_CASES, OUTBOX_JOB_CASES } from "./cases/job-cases.js";
import {
  AGENT_COLLECT_ROUTES,
  DESIGN_ROLES,
  ROLES,
  ROUTE_BODIES,
  idempotencyHeader,
  resourceId,
  urlFor,
  type Role,
} from "./cases/management-matrix.js";
import { ROUTE_CASES } from "./cases/route-cases.js";
import { ROUTE_EXEMPTIONS } from "./cases/route-exemptions.js";
import { routeKey } from "./engine/cases.js";
import { tenantMarkers } from "./engine/routes-engine.js";
import { readProductionSources, scanRegistrations } from "./engine/source-scan.js";

/**
 * GESTION · SUITE DE AISLAMIENTO COMPLETA DEL MODULO (GM6-09; SEC-01, SEC-10, SEC-12, SEC-19, SEC-20, SEC-21, SEC-29, SEC-34, SEC-35).
 *
 * Es la compuerta que cierra el modulo: NO repite las pruebas finas de cada hito (`management-ledger`, `-people-leases`, `-documents`,
 * `-installments`, `-indexes`, `-settlements`) sino que garantiza que NADA del registro quede sin cubrir, recorriendo todo lo que existe
 * hoy y fallando si aparece algo nuevo sin clasificar:
 *
 *  1. TABLAS: las 30 tablas de tenant de gestion (lista fija, contrastada contra `MODEL_REGISTRY`: una tabla nueva sin lista hace fallar).
 *     Por tabla: catalogo, RLS sin contexto / con `system`, lo de A invisible y no reescribible desde B, y el superadmin sin acceso
 *     (salvo la lectura de `ManagementStats`, que solo tiene conteos).
 *  2. RUTAS: todas las del registro REAL (una ruta nueva sin fila en `DESIGN_ROLES` o sin caso de SEC-01 falla): matriz completa
 *     ruta x rol x `agentsCanCollect` (SEC-29), 404 cruzado A->B y B->A en cada ruta con recurso (SEC-01, SEC-21) y 403
 *     `FEATURE_NOT_AVAILABLE` en cada una sin la feature (SEC-35), con la compuerta real de features.
 *  3. JOBS: cada cron y cada handler de gestion corre para A con datos de B presentes y B no cambia (SEC-34, SEC-09, SEC-12); los emails
 *     de gestion no llegan a nadie de B.
 *  4. `ManagementStats`: la unica tabla de gestion que el superadmin lee, y solo conteos; sus rutas y su SQL no llegan a personas,
 *     contratos ni libro (SEC-19).
 *
 * Todo SQL de las pruebas de tablas termina en ROLLBACK (`inContext`); lo que escribe la API por HTTP solo pasa con recursos
 * inexistentes o ajenos (404), es decir, no cambia nada.
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const TENANTS: readonly TenantKey[] = ["a", "b"];

/** Las 30 tablas de tenant del modulo de gestion (migraciones 063 a 069). Una nueva en `MODEL_REGISTRY` sin estar aca hace fallar la suite. */
const MANAGEMENT_TABLES = [
  "Alert",
  "CashAccount",
  "CashTransfer",
  "ContractLineTemplate",
  "Document",
  "Expense",
  "ExpenseOwnerShare",
  "ImportJob",
  "ImportRow",
  "Installment",
  "InstallmentLine",
  "LeaseContract",
  "LeaseContractGuarantor",
  "LeaseContractOwner",
  "LeasePayment",
  "LedgerAccount",
  "LedgerEntry",
  "LedgerTransaction",
  "ManagementSequence",
  "ManagementSettings",
  "ManagementStats",
  "OwnerSettlement",
  "PaymentAllocation",
  "PaymentOwnerShare",
  "Person",
  "PropertyOwner",
  "Receipt",
  "RentAdjustment",
  "SettlementLine",
  "SettlementPayAttempt",
] as const;
type MgmtTable = (typeof MANAGEMENT_TABLES)[number];

/** Las tablas de tenant que NO son de gestion (M1 a M10): clasificadas a proposito para que una tabla nueva obligue a decidir. */
const OTHER_TENANT_TABLES = [
  "AuditLog",
  "Charge",
  "Consent",
  "Contact",
  "DataExport",
  "Deployment",
  "ErrorLog",
  "Invitation",
  "Lead",
  "LeadActivity",
  "Listing",
  "ListingImpressionDay",
  "ListingStatusHistory",
  "ListingTranslation",
  "MetricEvent",
  "MetricRejection",
  "MetricSummary",
  "MetricSummaryDay",
  "OnboardingChecklistItem",
  "OnboardingRun",
  "OutboxJob",
  "PasswordResetToken",
  "Payment",
  "Post",
  "PostListing",
  "PostTranslation",
  "Property",
  "PropertyAmenity",
  "PropertyMedia",
  "PropertyRoom",
  "RefreshToken",
  "SearchEvent",
  "SearchSummary",
  "SitePreviewSession",
  "SitePreviewUse",
  "Subscription",
  "TenantFeature",
  "TenantSite",
  "TenantSiteVersion",
  "User",
  "Visit",
] as const;

const ALL_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;

/** Resultado de UNA sentencia del rol `app` en un contexto: o el SQLSTATE del error o las filas que toco. */
async function attempt(
  ctx: RawContext | null,
  sql: string,
  params: unknown[] = [],
): Promise<{ code?: string; rows?: number }> {
  return inContext(appClient, ctx, async (client) => {
    try {
      const result = await client.query(sql, params);
      return { rows: result.rowCount ?? 0 };
    } catch (error) {
      return { code: (error as { code?: string }).code ?? "SIN_CODIGO" };
    }
  });
}

/** Una sentencia de escritura que NO puede haber cambiado nada: fallo (privilegio, RLS, disparador) o 0 filas. */
const expectNoWrite = (result: { code?: string; rows?: number }, label: string): void => {
  if (result.code === undefined) expect(result.rows, `${label}: toco filas`).toBe(0);
};

/** Contextos de lectura de datos que NO son de tenant (D20, D47.5): superadmin en todas sus variantes y `system`. */
const OUTSIDE_CONTEXTS: { name: string; ctx: RawContext }[] = [
  { name: "superadmin", ctx: { role: "superadmin" } },
  { name: "superadmin + tenant_id", ctx: { role: "superadmin", tenantId: seed.a.id } },
  { name: "superadmin + audit_tenant_id", ctx: { role: "superadmin", auditTenantId: seed.a.id } },
  {
    name: "superadmin + audit_tenant_id + user_id",
    ctx: { role: "superadmin", auditTenantId: seed.a.id, userId: seed.superadminId },
  },
  { name: "system", ctx: { role: "system" } },
  { name: "system + tenant_id", ctx: { role: "system", tenantId: seed.a.id } },
];

// ---------------------------------------------------------------------------------------------------------------------------
describe("inventario · nada de gestion queda sin clasificar", () => {
  it("las tablas de tenant del registro son EXACTAMENTE las de gestion mas las de otros modulos (una tabla nueva sin lista falla)", () => {
    const registered = tenantColumnTables();
    const known: string[] = [...MANAGEMENT_TABLES, ...OTHER_TENANT_TABLES].sort();
    const unclassified = registered.filter((table) => !known.includes(table));
    const orphans = known.filter((table) => !registered.includes(table));
    expect(
      unclassified,
      "Tabla de tenant NUEVA sin clasificar: si es de gestion agreguela a MANAGEMENT_TABLES (y a sus pruebas), si no a OTHER_TENANT_TABLES (test/isolation/management-all.iso.test.ts)",
    ).toEqual([]);
    expect(orphans, "tablas de la lista que ya no estan en MODEL_REGISTRY").toEqual([]);
    expect(MANAGEMENT_TABLES).toHaveLength(30);
  });

  it("la unica tabla global de gestion es IndexValue y la unica vista es LedgerBalance (SEC-33, INV-04)", async () => {
    const globals = Object.entries(MODEL_REGISTRY)
      .filter(([, entry]) => entry.scope === "global" && "globalRls" in entry)
      .map(([table]) => table);
    expect(globals).toContain("IndexValue");
    const { rows: views } = await migrator.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'v' ORDER BY 1`,
    );
    expect(views.map((view) => view.relname)).toContain("LedgerBalance");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("tablas · SEC-10 / SEC-12 / SEC-19 / SEC-20 / SEC-21 sobre las 30 tablas de gestion", () => {
  /** Filas de cada tabla por tenant en el mundo de la suite (como `migrator`). */
  const populated: Record<string, Record<TenantKey, number>> = {};

  beforeAll(async () => {
    // `ManagementStats` la escribe el job `management-stats`: una fila por tenant para que la lectura del superadmin no sea vacua.
    for (const key of TENANTS) {
      await migrator.query(
        `INSERT INTO "ManagementStats" ("tenantId","peopleCount","refreshedAt") VALUES ($1, 3, now()) ON CONFLICT DO NOTHING`,
        [seed[key].id],
      );
    }
    for (const table of MANAGEMENT_TABLES) {
      populated[table] = {
        a: await countRows(migrator, table, `"tenantId" = '${seed.a.id}'`),
        b: await countRows(migrator, table, `"tenantId" = '${seed.b.id}'`),
      };
    }
  });

  it("la siembra cubre TODAS las tablas con filas en AMBOS tenants (si no, las pruebas de abajo serian vacuas)", () => {
    const empty = MANAGEMENT_TABLES.filter(
      (table) => populated[table]!.a === 0 || populated[table]!.b === 0,
    );
    expect(
      empty,
      "tablas de gestion sin filas sembradas en A o en B (agregarlas a test-utils/seed.ts)",
    ).toEqual([]);
  });

  for (const table of MANAGEMENT_TABLES) {
    describe(table, () => {
      it("SEC-20 · catalogo: tenantId NOT NULL, RLS ENABLE + FORCE, solo politicas de tenant, privilegios exactos y sin permisos fuera de un tenant", async () => {
        const column = await migrator.query<{ is_nullable: string }>(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name = $1 AND column_name = 'tenantId'`,
          [table],
        );
        expect(column.rows[0]?.is_nullable).toBe("NO");
        const flags = await migrator.query<{
          relrowsecurity: boolean;
          relforcerowsecurity: boolean;
        }>(
          `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1 AND relkind = 'r'`,
          [table],
        );
        expect(flags.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
        const policies = await migrator.query<{
          policyname: string;
          cmd: string;
          qual: string | null;
          with_check: string | null;
        }>(`SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = $1`, [
          table,
        ]);
        expect(policies.rows.length).toBeGreaterThan(0);
        for (const policy of policies.rows) {
          const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
          if (policy.policyname.startsWith("tenant_isolation")) {
            // Contexto de tenant plano: ni `superadmin` ni `system` caben.
            expect(text, policy.policyname).toContain("app.tenant_id");
            expect(text, policy.policyname).toContain("app.role");
            expect(text, policy.policyname).not.toMatch(/'superadmin'|'system'/);
          } else {
            // La unica politica fuera de un tenant es la lectura de `ManagementStats` (D47.5).
            expect([table, policy.policyname, policy.cmd]).toEqual([
              "ManagementStats",
              "superadmin_read",
              "SELECT",
            ]);
          }
        }
        const granted = (
          await migrator.query<{ privilege_type: string }>(
            `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee = 'app'`,
            [table],
          )
        ).rows
          .map((row) => row.privilege_type)
          .sort();
        const entry = MODEL_REGISTRY[table as MgmtTable] as {
          appPrivileges?: readonly string[];
        };
        expect(granted, "privilegios del rol app").toEqual(
          [...(entry.appPrivileges ?? ALL_PRIVILEGES)].sort(),
        );
        expect(MODEL_REGISTRY[table as MgmtTable].scope).toBe("tenant-column");
      });

      it("SEC-10 / SEC-12 · sin contexto, con `system` y con A pidiendo lo de B: 0 filas; con su tenant, solo lo propio", async () => {
        for (const key of TENANTS) {
          const own = populated[table]![key];
          const theirs = otherTenant(key);
          await inContext(appClient, { tenantId: seed[key].id }, async (client) => {
            expect(await countRows(client, table), `${table}: lo visible para ${key}`).toBe(own);
            expect(
              await countRows(client, table, `"tenantId" = '${seed[theirs].id}'`),
              `${table}: filas de ${theirs} visibles para ${key}`,
            ).toBe(0);
            expect(
              await countRows(client, table, `"tenantId" <> '${seed[key].id}'`),
              `${table}: filas ajenas visibles para ${key}`,
            ).toBe(0);
          });
        }
        await inContext(appClient, null, async (client) => {
          expect(await countRows(client, table), `${table}: sin app.tenant_id`).toBe(0);
        });
        await inContext(appClient, { role: "system" }, async (client) => {
          expect(await countRows(client, table), `${table}: con system`).toBe(0);
        });
      });

      it("SEC-21 · desde un tenant no se puede reasignar ni borrar lo del otro, ni mover lo propio al otro (WITH CHECK)", async () => {
        for (const key of TENANTS) {
          const theirs = otherTenant(key);
          const before = await countRows(migrator, table, `"tenantId" = '${seed[theirs].id}'`);
          // Reasignar filas ajenas: no las ve (0 filas). Mover las propias al otro tenant: el WITH CHECK o un privilegio lo impide.
          expectNoWrite(
            await attempt(
              { tenantId: seed[key].id },
              `UPDATE "${table}" SET "tenantId" = "tenantId" WHERE "tenantId" = $1`,
              [seed[theirs].id],
            ),
            `${table}: UPDATE de filas de ${theirs} desde ${key}`,
          );
          expectNoWrite(
            await attempt(
              { tenantId: seed[key].id },
              `DELETE FROM "${table}" WHERE "tenantId" = $1`,
              [seed[theirs].id],
            ),
            `${table}: DELETE de filas de ${theirs} desde ${key}`,
          );
          const moved = await attempt(
            { tenantId: seed[key].id },
            `UPDATE "${table}" SET "tenantId" = $1 WHERE "tenantId" = $2`,
            [seed[theirs].id, seed[key].id],
          );
          expectNoWrite(moved, `${table}: mover filas de ${key} a ${theirs}`);
          expect(
            await countRows(migrator, table, `"tenantId" = '${seed[theirs].id}'`),
            `${table}: cambio la cantidad de filas de ${theirs}`,
          ).toBe(before);
        }
      });

      it("SEC-19 · el superadmin y `system` (con o sin tenant, con o sin auditoria) no leen ni escriben; solo `ManagementStats` se lee", async () => {
        const total = populated[table]!.a + populated[table]!.b;
        const before = await countRows(migrator, table);
        for (const { name, ctx } of OUTSIDE_CONTEXTS) {
          // La unica excepcion de D47.5: el superadmin lee `ManagementStats` (politica `superadmin_read`); `system` no.
          const readable = table === "ManagementStats" && ctx.role === "superadmin";
          await inContext(appClient, ctx, async (client) => {
            expect(await countRows(client, table), `${table} visible para ${name}`).toBe(
              readable ? total : 0,
            );
          });
          expectNoWrite(
            await attempt(ctx, `UPDATE "${table}" SET "tenantId" = "tenantId"`),
            `${table}: UPDATE como ${name}`,
          );
          expectNoWrite(
            await attempt(ctx, `DELETE FROM "${table}"`),
            `${table}: DELETE como ${name}`,
          );
          // Un INSERT nunca prospera fuera de un tenant: sin politica de escritura (o sin privilegio) la base lo rechaza.
          const insert = await attempt(ctx, `INSERT INTO "${table}" ("tenantId") VALUES ($1)`, [
            seed.a.id,
          ]);
          expect(insert.code, `${table}: INSERT como ${name} no debe prosperar`).toBeDefined();
        }
        expect(await countRows(migrator, table), `${table}: cambio la cantidad de filas`).toBe(
          before,
        );
      });

      it("SEC-20 · el guard del ORM lanza si la consulta no lleva tenantId o lleva el del otro tenant, y con el propio devuelve solo lo propio", async () => {
        const model = Object.values(world.sequelize.models).find(
          (candidate) => candidate.getTableName() === table,
        ) as ModelStatic<Model> | undefined;
        expect(model, `${table}: sin modelo de Sequelize registrado`).toBeDefined();
        await withTenantContext(world.sequelize, seed.a.id, async () => {
          await expect(model!.findAll({}), "findAll sin tenantId").rejects.toBeInstanceOf(
            TenantGuardError,
          );
          await expect(
            model!.findAll({ where: { tenantId: seed.b.id } }),
            "findAll del otro tenant",
          ).rejects.toBeInstanceOf(TenantGuardError);
          await expect(model!.count({}), "count sin tenantId").rejects.toBeInstanceOf(
            TenantGuardError,
          );
          await expect(
            model!.destroy({ where: {} }),
            "destroy sin tenantId",
          ).rejects.toBeInstanceOf(TenantGuardError);
          const rows = await model!.findAll({ where: { tenantId: seed.a.id } });
          expect(rows.length, "filas propias").toBe(populated[table]!.a);
          expect(rows.every((row) => row.get("tenantId") === seed.a.id)).toBe(true);
        });
      });
    });
  }

  it("la vista LedgerBalance hereda la RLS de quien consulta: 0 filas sin tenant, fuera de un tenant y desde el otro (INV-04)", async () => {
    for (const key of TENANTS) {
      const own = await countRows(migrator, "LedgerBalance", `"tenantId" = '${seed[key].id}'`);
      expect(own).toBeGreaterThan(0);
      await inContext(appClient, { tenantId: seed[key].id }, async (client) => {
        expect(await countRows(client, "LedgerBalance")).toBe(own);
        expect(
          await countRows(client, "LedgerBalance", `"tenantId" = '${seed[otherTenant(key)].id}'`),
        ).toBe(0);
      });
    }
    await inContext(appClient, null, async (client) => {
      expect(await countRows(client, "LedgerBalance")).toBe(0);
    });
    for (const { name, ctx } of OUTSIDE_CONTEXTS) {
      await inContext(appClient, ctx, async (client) => {
        expect(await countRows(client, "LedgerBalance"), name).toBe(0);
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("rutas · el registro REAL de gestion, ruta por ruta", () => {
  const { registry } = world.buildApp();
  const routes = listManagementRoutes(registry);
  const keys = routes.map(routeKey).sort();

  const setAgentsCanCollect = async (value: boolean): Promise<void> => {
    for (const tenantId of [seed.a.id, seed.b.id]) {
      await migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId","agentsCanCollect") VALUES ($1, $2)
         ON CONFLICT ("tenantId") DO UPDATE SET "agentsCanCollect" = $2`,
        [tenantId, value],
      );
    }
  };

  it("inventario · toda ruta de gestion tiene su fila de roles de diseño, su caso de SEC-01 (o exencion) y recursos resolubles (ninguna ruta nueva queda fuera)", () => {
    expect(routes.length, "una suite sin rutas no prueba nada").toBeGreaterThanOrEqual(80);
    expect(keys, "rutas del registro vs DESIGN_ROLES (cases/management-matrix.ts)").toEqual(
      Object.keys(DESIGN_ROLES).sort(),
    );
    for (const route of routes) {
      const key = routeKey(route);
      expect(
        ROUTE_CASES[key] !== undefined || ROUTE_EXEMPTIONS[key] !== undefined,
        `${key}: sin caso de aislamiento`,
      ).toBe(true);
      expect(ROUTE_EXEMPTIONS[key], `${key}: una ruta de gestion no se exime`).toBeUndefined();
      for (const resource of route.resources) {
        expect(
          MODEL_REGISTRY[resource.model as keyof typeof MODEL_REGISTRY],
          `${key}: el modelo ${resource.model} no esta en MODEL_REGISTRY`,
        ).toBeDefined();
        // Ids de los DOS tenants, distintos entre si (si no, el cruce A/B no probaria nada).
        expect(resourceId(seed, resource.model, "a")).not.toBe(
          resourceId(seed, resource.model, "b"),
        );
      }
      if (route.lists) {
        expect(
          MODEL_REGISTRY[route.lists as keyof typeof MODEL_REGISTRY],
          `${key}: lists`,
        ).toBeDefined();
      }
    }
    for (const key of AGENT_COLLECT_ROUTES) expect(keys, key).toContain(key);
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
    // Ninguna ruta fuera del prefijo usa la feature, y todas las del prefijo la exigen con suscripcion.
    const outside = listRoutes(registry).filter(
      (route) => !route.path.startsWith(MGMT) && route.feature === MANAGEMENT_FEATURE,
    );
    expect(outside.map(routeKey)).toEqual([]);
    for (const route of routes) {
      expect(route.surface, routeKey(route)).toBe("panel");
      expect(route.feature, routeKey(route)).toBe(MANAGEMENT_FEATURE);
      expect(route.subscription, routeKey(route)).toBe("required");
      expect(route.roles.length, routeKey(route)).toBeGreaterThan(0);
    }
    // Solo el agente de las rutas de la lista de excepciones; ni el libro ni los ajustes.
    const withAgent = routes.filter((route) => route.roles.includes("agent")).map(routeKey);
    expect(withAgent.sort()).toEqual([...MANAGEMENT_AGENT_ROUTES].sort());
    for (const key of withAgent) expect(key).not.toMatch(/\/(ledger|settings)(\/|$)/);
  });

  it("SEC-29 · matriz completa ruta x rol x `agentsCanCollect`: 403 FORBIDDEN donde el diseño no admite el rol (o el agente cobra sin permiso), y ninguna escritura", async () => {
    const counts = { denied: 0, allowed: 0 };
    for (const collect of [true, false]) {
      await setAgentsCanCollect(collect);
      // La configuracion cambia el estado de A y B (`ManagementSettings`): la foto se toma DESPUES de fijarla.
      const snapshot = await bothSnapshots(world);
      for (const route of routes) {
        const key = routeKey(route);
        const hasParam = route.path.includes(":");
        for (const role of ROLES) {
          const allowedByDesign = DESIGN_ROLES[key]!.includes(role);
          const collectBlocked = role === "agent" && AGENT_COLLECT_ROUTES.includes(key) && !collect;
          const expectDenied = !allowedByDesign || collectBlocked;
          const headers = { ...bearer(world.panelToken("a", role)), ...idempotencyHeader(key) };
          // Sonda que no cambia nada: con `:id`, un recurso ajeno (404); sin `:id`, una consulta o un cuerpo invalidos.
          const url = hasParam ? urlFor(seed, route, "b") : probeUrl(route);
          const res = await send(world.app, route.method, url, headers, probeBody(key, route));
          if (expectDenied) {
            expect(
              res.status,
              `${key} · ${role} · agentsCanCollect=${String(collect)}: ${res.text}`,
            ).toBe(403);
            expect(res.body.code, `${key} · ${role}`).toBe("FORBIDDEN");
            counts.denied += 1;
          } else {
            expect(
              [401, 403].includes(res.status),
              `${key} · ${role} · agentsCanCollect=${String(collect)}: ${String(res.status)} ${res.text}`,
            ).toBe(false);
            expect(res.status, `${key} · ${role}: error del servidor`).toBeLessThan(500);
            counts.allowed += 1;
          }
        }
      }
      await expectUnchanged(world, snapshot, `matriz agentsCanCollect=${String(collect)}`);
    }
    await setAgentsCanCollect(false);
    expect(counts.denied).toBeGreaterThan(0);
    expect(counts.allowed).toBeGreaterThan(0);
    expect(counts.denied + counts.allowed).toBe(routes.length * ROLES.length * 2);
  });

  it("SEC-29 · sin `agentsCanCollect`, el agente que cobra recibe 403 aunque nombre recursos ajenos o inexistentes, y con el la ruta lo deja pasar", async () => {
    const body = (contractId: string, cashAccountId: string) => ({
      contractId,
      cashAccountId,
      amount: 1000,
      receivedOn: "2026-11-11",
      method: "cash",
    });
    const headers = {
      ...bearer(world.panelToken("a", "agent")),
      "Idempotency-Key": "iso-gm6-09-agent-collect",
    };
    for (const collect of [false, true]) {
      await setAgentsCanCollect(collect);
      const snapshot = await bothSnapshots(world);
      const statuses: number[] = [];
      for (const payload of [
        body(seed.b.contractId, seed.b.cashAccountId),
        body("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"),
      ]) {
        const res = await send(world.app, "post", `${MGMT}/payments`, headers, payload);
        statuses.push(res.status);
        if (!collect) expect(res.body.code, res.text).toBe("FORBIDDEN");
      }
      if (collect) expect(statuses, "con el permiso, un contrato ajeno es 404").toEqual([404, 404]);
      else expect(statuses).toEqual([403, 403]);
      await expectUnchanged(world, snapshot, `cobro del agente collect=${String(collect)}`);
    }
    await setAgentsCanCollect(false);
  });

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`SEC-01 / SEC-21 · en CADA ruta con recurso, lo de ${theirs.toUpperCase()} pedido por ${mine.toUpperCase()} (todo rol que la ruta admite, con el x-tenant-id ajeno) da el MISMO 404 que un id inexistente y nada cambia`, async () => {
      await setAgentsCanCollect(true);
      const withResource = routes.filter((route) => route.resources.length > 0);
      expect(withResource.length).toBeGreaterThanOrEqual(50);
      const snapshot = await bothSnapshots(world);
      const markers = tenantMarkers(world, theirs);
      const shape = (res: { status: number; body: { code?: unknown; message?: unknown } }) =>
        JSON.stringify({ status: res.status, code: res.body.code, message: res.body.message });
      let checked = 0;
      for (const route of withResource) {
        const key = routeKey(route);
        for (const role of DESIGN_ROLES[key]!) {
          const headers = {
            ...bearer(world.panelToken(mine, role)),
            ...idempotencyHeader(key),
            "x-tenant-id": seed[theirs].id,
          };
          const body = probeBody(key, route);
          const foreign = await send(
            world.app,
            route.method,
            urlFor(seed, route, theirs),
            headers,
            body,
          );
          const missing = await send(
            world.app,
            route.method,
            urlFor(seed, route, theirs, true),
            headers,
            body,
          );
          expect(
            foreign.status,
            `${key} (${role} de ${mine}) con recurso de ${theirs}: ${foreign.text}`,
          ).toBe(404);
          expect(shape(foreign), `${key} (${role}): se distingue de un id inexistente`).toBe(
            shape(missing),
          );
          for (const marker of markers) {
            expect(foreign.text, `${key} (${role}): filtra ${marker}`).not.toContain(marker);
          }
          checked += 1;
        }
      }
      expect(checked, "rutas con recurso x roles que las admiten").toBe(
        withResource.reduce((sum, route) => sum + DESIGN_ROLES[routeKey(route)]!.length, 0),
      );
      await expectUnchanged(world, snapshot, `404 cruzado ${mine}->${theirs}`);
      await setAgentsCanCollect(false);
    });
  }

  it("SEC-01 · los listados y lecturas sin recurso de A no traen ningun dato de B (y viceversa), con cada rol que los admite", async () => {
    await setAgentsCanCollect(true);
    const reads = routes.filter((route) => route.method === "get" && !route.path.includes(":"));
    expect(reads.length).toBeGreaterThanOrEqual(15);
    for (const [mine, theirs] of [
      ["a", "b"],
      ["b", "a"],
    ] as const) {
      const markers = tenantMarkers(world, theirs);
      for (const route of reads) {
        const key = routeKey(route);
        for (const role of DESIGN_ROLES[key]!) {
          const res = await send(
            world.app,
            "get",
            probeUrl(route, mine),
            bearer(world.panelToken(mine, role)),
          );
          expect(res.status, `${key} (${role} de ${mine}): ${res.text}`).toBeLessThan(500);
          for (const marker of markers) {
            expect(res.text, `${key} (${role} de ${mine}) filtra ${marker}`).not.toContain(marker);
          }
        }
      }
    }
    await setAgentsCanCollect(false);
  });

  describe("SEC-35 · ninguna ruta accesible sin la feature `management`, con la compuerta REAL de features", () => {
    const real = world.harness.build();
    const realRoutes = listManagementRoutes(real.registry);

    const setFeature = async (key: TenantKey, enabled: boolean | null): Promise<void> => {
      await migrator.query(
        `DELETE FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = $2`,
        [seed[key].id, MANAGEMENT_FEATURE],
      );
      if (enabled !== null) {
        await migrator.query(
          `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,$2,$3,'addon')`,
          [seed[key].id, MANAGEMENT_FEATURE, enabled],
        );
      }
    };

    afterAll(async () => {
      await setFeature("a", null);
      await setFeature("b", null);
    });

    it("la app con la compuerta real expone EXACTAMENTE las mismas rutas de gestion que el registro de la suite", () => {
      expect(realRoutes.map(routeKey).sort()).toEqual(keys);
    });

    for (const [name, state] of [
      ["sin fila de la feature", null],
      ["con la feature desactivada", false],
    ] as const) {
      it(`${name}: TODA ruta responde 403 FEATURE_NOT_AVAILABLE a cada rol que la admite, y no cambia nada (B con la feature no se afecta)`, async () => {
        await setFeature("a", state);
        await setFeature("b", true);
        const snapshot = await bothSnapshots(world);
        let checked = 0;
        for (const route of realRoutes) {
          const key = routeKey(route);
          for (const role of ROLES) {
            if (!DESIGN_ROLES[key]!.includes(role)) continue;
            const res = await send(
              real.app,
              route.method,
              route.path.replace(/:[A-Za-z]+/g, seed.a.contractId),
              { ...bearer(world.panelToken("a", role)), ...idempotencyHeader(key) },
              route.hasBody ? {} : undefined,
            );
            expect(res.status, `${key} (${role}): ${res.text}`).toBe(403);
            expect(res.body.code, `${key} (${role})`).toBe("FEATURE_NOT_AVAILABLE");
            checked += 1;
          }
        }
        expect(checked).toBeGreaterThanOrEqual(realRoutes.length);
        await expectUnchanged(world, snapshot, `403 por feature (${name})`);
      });
    }

    it("con la feature solo en B: B pasa (200 en sus lecturas), A sigue en 403, y con la feature en A un recurso de B sigue dando 404", async () => {
      await setFeature("a", null);
      await setFeature("b", true);
      const reads = realRoutes.filter(
        (route) => route.method === "get" && !route.path.includes(":"),
      );
      for (const route of reads) {
        const ownerB = await send(
          real.app,
          "get",
          probeUrl(route, "b"),
          bearer(world.panelToken("b", "owner")),
        );
        expect([401, 403].includes(ownerB.status), `B ${routeKey(route)}: ${ownerB.text}`).toBe(
          false,
        );
        const ownerA = await send(
          real.app,
          "get",
          probeUrl(route, "a"),
          bearer(world.panelToken("a", "owner")),
        );
        expect(ownerA.status, `A ${routeKey(route)}`).toBe(403);
        expect(ownerA.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      await setFeature("a", true);
      const cross = await send(
        real.app,
        "get",
        `${MGMT}/ledger/transactions/${seed.b.ledgerTransactionId}`,
        bearer(world.panelToken("a", "owner")),
      );
      expect(cross.status).toBe(404);
      for (const marker of tenantMarkers(world, "b")) expect(cross.text).not.toContain(marker);
    });
  });
});

/** Query minima que la ruta exige para llegar a su handler (si no, 422 antes de mirar el recurso). */
function probeUrl(route: { path: string }, key: TenantKey = "a"): string {
  if (route.path === `${MGMT}/documents`) {
    return `${route.path}?ownerType=lease_contract&ownerId=${seed[key].contractId}`;
  }
  if (route.path === `${MGMT}/reports/ledger.csv`) return route.path; // sin rango: 422, no consume el cupo ni deja AuditLog
  return route.path;
}

/** Cuerpo de la sonda: el valido por su forma de las rutas con `:id` y uno vacio o invalido en el resto (no crea nada). */
function probeBody(key: string, route: { path: string; method: string }): unknown {
  if (route.method === "get" || route.method === "delete") return undefined;
  if (key === `POST ${MGMT}/payments`) {
    return {
      contractId: seed.b.contractId,
      cashAccountId: seed.b.cashAccountId,
      amount: 1000,
      receivedOn: "2026-11-11",
      method: "cash",
    };
  }
  if (route.path.includes(":")) {
    return ROUTE_BODIES[key.replace(MGMT, "").replace("/api/v1", "")] ?? {};
  }
  if (key.includes("/settings")) return { receiptPointOfSale: -1 };
  return {};
}

// ---------------------------------------------------------------------------------------------------------------------------
describe("jobs · SEC-34 / SEC-09 / SEC-12 · cada job de gestion corre con su tenant y no toca al otro", () => {
  const START = "2026-11-11T12:00:00.000Z";
  const registrations = scanRegistrations(readProductionSources());

  /** Crons de gestion (con su caso en `CRON_CASES`) y los de otros modulos: una cron nuevo sin clasificar falla. */
  const MANAGEMENT_CRONS = [
    "adjustments-prepare",
    "index-sync",
    "installments-generate",
    "management-alerts",
    "management-stats",
    "management-sweep",
  ];
  const OTHER_CRONS = [
    "billing-lifecycle",
    "billing-pending-poll",
    "billing-reconcile",
    "catalog-reassign",
    "commercial-retention",
    "media-orphans",
    "metrics-horizon",
    "metrics-summary",
    "preview-sessions",
  ];

  it("todo cron registrado en src/ esta clasificado (de gestion o no) y los de gestion tienen caso con verificacion de la pasada completa", () => {
    const registered = [...registrations.cronNames.keys()].sort();
    const unclassified = registered.filter(
      (name) => !MANAGEMENT_CRONS.includes(name) && !OTHER_CRONS.includes(name),
    );
    expect(
      unclassified,
      "Cron NUEVO sin clasificar: agreguelo a MANAGEMENT_CRONS u OTHER_CRONS (test/isolation/management-all.iso.test.ts) y a CRON_CASES",
    ).toEqual([]);
    for (const name of MANAGEMENT_CRONS) {
      expect(registered, `el cron ${name} ya no esta registrado`).toContain(name);
      expect(CRON_CASES[name], `${name}: sin caso en CRON_CASES`).toBeDefined();
      expect(CRON_CASES[name]!.verifyAll, `${name}: sin verifyAll`).toBeDefined();
    }
  });

  it("el handler `management_import` y el job `email` (que lleva los emails de gestion) tienen caso de aislamiento", () => {
    expect(OUTBOX_JOB_CASES.management_import).toBeDefined();
    expect(OUTBOX_JOB_CASES.email).toBeDefined();
    expect([...registrations.handlerTypes.keys()]).toContain("management_import");
  });

  for (const name of MANAGEMENT_CRONS) {
    it(`SEC-34 · cron '${name}': para A con datos de B presentes B no cambia; una pasada sobre ambos procesa a cada uno en SU transaccion`, async () => {
      const cronCase = CRON_CASES[name]!;
      await cronCase.prepare?.(world);
      const beforeB = await snapshotTenant(migrator, seed.b.id);
      await cronCase.run(world, new FakeClock(START), [seed.a.id]);
      expect(
        diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id)),
        `${name}: B cambio`,
      ).toEqual([]);
      await cronCase.verify?.(world);
      // Simetria (SEC-12): corrido solo para B, A no cambia.
      const beforeA = await snapshotTenant(migrator, seed.a.id);
      await cronCase.run(world, new FakeClock(START), [seed.b.id]);
      expect(
        diffSnapshots(beforeA, await snapshotTenant(migrator, seed.a.id)),
        `${name}: A cambio`,
      ).toEqual([]);
      await cronCase.prepare?.(world);
      await cronCase.run(world, new FakeClock(START), [seed.a.id, seed.b.id]);
      await cronCase.verifyAll!(world);
    });
  }

  describe("el job `management_import`", () => {
    const jobCase = OUTBOX_JOB_CASES.management_import;

    it("corrido para A con una importacion de B presente: solo ve y escribe lo de A, y B no cambia", async () => {
      await clearOutbox(migrator);
      await jobCase.prepare?.(world);
      const clock = new FakeClock(START);
      const observations: { seenTenantIds: string[]; crossTenantWrites: number; jobId: string }[] =
        [];
      const inner = jobCase.handler(world, (observation) => observations.push(observation));
      const registry = new HandlerRegistry().register("management_import", inner);
      const aPayload = await jobCase.payloadFor?.(world, seed.a.id);
      const bPayload = await jobCase.payloadFor?.(world, seed.b.id);
      const aJob = await insertJob(migrator, {
        tenantId: seed.a.id,
        type: "management_import",
        key: "iso-all:import:a",
        nextRunAt: clock.now(),
        ...(aPayload ? { payload: aPayload } : {}),
      });
      const bJob = await insertJob(migrator, {
        tenantId: seed.b.id,
        type: "management_import",
        key: "iso-all:import:b",
        nextRunAt: clock.now(),
        ...(bPayload ? { payload: bPayload } : {}),
      });
      const beforeB = await snapshotTenant(migrator, seed.b.id);
      const summary = await createOutboxRunner({
        sequelize: world.sequelize,
        registry,
        jitter: () => 0,
        config: { backoffBaseMs: 1_000, backoffMaxMs: 60_000, maxAttempts: 3 },
      }).runOnce(clock, { tenantIds: [seed.a.id] });
      expect(summary.claimed).toBe(1);
      for (const observation of observations) {
        expect(observation.seenTenantIds.every((id) => id === seed.a.id)).toBe(true);
        expect(observation.crossTenantWrites).toBe(0);
      }
      expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
      const [a] = await outboxRows(migrator, `"id" = '${aJob}'`);
      const [b] = await outboxRows(migrator, `"id" = '${bJob}'`);
      expect(a?.status).toBe("done");
      expect([b?.status, b?.attempts]).toEqual(["pending", 0]);
      await clearOutbox(migrator);
    });
  });

  describe("los emails de gestion (job `email`: resumen de alertas, aviso de ajuste, liquidacion emitida)", () => {
    it("corridos para A con datos de B presentes: solo se envian a usuarios de A, un id de B en el job de A no envia nada, y B no cambia", async () => {
      await clearOutbox(migrator);
      const sender = new FakeEmailSender();
      const handler = createManagementEmailHandler({
        sequelize: world.sequelize,
        sender,
        logger: { info() {}, warn() {} },
        fallbackFromAddress: "avisos@smartprop.example.com",
      });
      const registry = new HandlerRegistry().register("email", handler);
      const clock = new FakeClock(START);
      // El resumen necesita una alerta abierta y el aviso activado en A y en B.
      for (const key of TENANTS) {
        await migrator.query(
          `INSERT INTO "ManagementSettings" ("tenantId","alertDigestEnabled") VALUES ($1, true)
           ON CONFLICT ("tenantId") DO UPDATE SET "alertDigestEnabled" = true`,
          [seed[key].id],
        );
      }
      const jobs = [
        { key: `alerts-digest:${seed.a.id}:2026-11-11`, payload: { template: "alerts_digest" } },
        {
          key: "adjustment:own:notice",
          payload: { template: "rent_adjustment_notice", adjustmentId: seed.a.adjustmentId },
        },
        {
          // El job es de A pero nombra el ajuste y la liquidacion de B: el handler no los resuelve.
          key: "adjustment:foreign:notice",
          payload: { template: "rent_adjustment_notice", adjustmentId: seed.b.adjustmentId },
        },
        {
          key: "settlement:foreign:email",
          payload: { template: "settlement_issued", settlementId: seed.b.ownerSettlementId },
        },
      ];
      for (const [index, job] of jobs.entries()) {
        await insertJob(migrator, {
          tenantId: seed.a.id,
          key: `iso-all:email:${String(index)}:${job.key}`,
          nextRunAt: clock.now(),
          payload: job.payload,
        });
      }
      const beforeB = await snapshotTenant(migrator, seed.b.id);
      await createOutboxRunner({
        sequelize: world.sequelize,
        registry,
        jitter: () => 0,
        config: { backoffBaseMs: 1_000, backoffMaxMs: 60_000, maxAttempts: 1 },
      }).runOnce(clock, { tenantIds: [seed.a.id] });
      const { rows: usersB } = await migrator.query<{ email: string }>(
        `SELECT "email" FROM "User" WHERE "tenantId" = $1`,
        [seed.b.id],
      );
      const { rows: peopleB } = await migrator.query<{ email: string }>(
        `SELECT "emailNorm" AS "email" FROM "Person" WHERE "tenantId" = $1 AND "emailNorm" IS NOT NULL`,
        [seed.b.id],
      );
      const emailsB = new Set([...usersB, ...peopleB].map((row) => row.email.toLowerCase()));
      for (const mail of sender.sent) {
        for (const recipient of mail.to) {
          expect(
            emailsB.has(recipient.toLowerCase()),
            `un email de gestion de A llego a ${recipient}, que es de B`,
          ).toBe(false);
        }
        expect(`${mail.subject}\n${mail.text ?? ""}`).not.toContain(seed.b.ownerPersonName);
      }
      expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
      await clearOutbox(migrator);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("ManagementStats · SEC-19 · lo unico de gestion que el superadmin lee, y solo conteos", () => {
  it("el superadmin lee las filas de AMBOS tenants y la tabla solo tiene conteos y marcas de tiempo (sin texto libre)", async () => {
    await migrator.query(
      `INSERT INTO "ManagementStats" ("tenantId","peopleCount","refreshedAt") SELECT "id", 1, now() FROM "Tenant" WHERE "id" = ANY($1::uuid[])
       ON CONFLICT DO NOTHING`,
      [[seed.a.id, seed.b.id]],
    );
    await inContext(
      appClient,
      { role: "superadmin", userId: seed.superadminId },
      async (client) => {
        const { rows } = await client.query<{ tenantId: string }>(
          `SELECT "tenantId" FROM "ManagementStats"`,
        );
        expect(rows.map((row) => row.tenantId).sort()).toEqual([seed.a.id, seed.b.id].sort());
      },
    );
    const { rows: columns } = await migrator.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'ManagementStats' ORDER BY ordinal_position`,
    );
    for (const column of columns) {
      expect(
        ["uuid", "integer", "timestamp with time zone"],
        `ManagementStats.${column.column_name} (${column.data_type}) no es un conteo ni una marca de tiempo`,
      ).toContain(column.data_type);
    }
  });

  it("el superadmin no escribe `ManagementStats` y un tenant no la lee con otro tenant_id; las demas tablas de gestion siguen en 0 para el", async () => {
    for (const ctx of [
      { role: "superadmin" as const, userId: seed.superadminId },
      { role: "system" as const },
    ]) {
      expectNoWrite(
        await attempt(ctx, `UPDATE "ManagementStats" SET "peopleCount" = 999`),
        "UPDATE ManagementStats",
      );
      expectNoWrite(await attempt(ctx, `DELETE FROM "ManagementStats"`), "DELETE ManagementStats");
    }
    expect(await countRows(migrator, "ManagementStats", `"peopleCount" = 999`)).toBe(0);
    await inContext(
      appClient,
      { role: "superadmin", userId: seed.superadminId },
      async (client) => {
        for (const table of MANAGEMENT_TABLES.filter((name) => name !== "ManagementStats")) {
          expect(await countRows(client, table), `${table} visible para el superadmin`).toBe(0);
        }
      },
    );
  });

  it("GET /admin/tenants/:id/management devuelve SOLO conteos (sin personas, contratos, libro ni nombres) y un usuario de tenant no entra", async () => {
    const before = await bothSnapshots(world);
    const personalMarkers = [
      ...tenantMarkers(world, "a"),
      ...tenantMarkers(world, "b"),
      seed.a.ownerPersonName,
      seed.b.ownerPersonName,
      seed.a.ownerPersonDocument,
      seed.b.ownerPersonDocument,
      seed.a.ownerPersonCbu,
      seed.b.ownerPersonCbu,
    ].filter((marker) => marker !== seed.a.id && marker !== seed.b.id);
    for (const key of TENANTS) {
      const res = await send(
        world.app,
        "get",
        `/api/v1/admin/tenants/${seed[key].id}/management`,
        bearer(world.superadminToken()),
      );
      expect(res.status, res.text).toBe(200);
      const data = res.body.data as {
        featureEnabled: boolean;
        stats: Record<string, unknown> | null;
      };
      expect(Object.keys(data).sort()).toEqual(["featureEnabled", "stats"]);
      expect(data.stats, "la fila de conteos").not.toBeNull();
      for (const [name, value] of Object.entries(data.stats!)) {
        expect(
          typeof value === "number" || value === null || /^\d{4}-\d{2}-\d{2}T/.test(String(value)),
          `stats.${name} no es un conteo ni una fecha`,
        ).toBe(true);
      }
      for (const marker of personalMarkers)
        expect(res.text, `filtra ${marker}`).not.toContain(marker);
    }
    for (const role of ROLES as readonly Role[]) {
      const res = await send(
        world.app,
        "get",
        `/api/v1/admin/tenants/${seed.a.id}/management`,
        bearer(world.panelToken("a", role)),
      );
      expect(res.status, `${role}: ${res.text}`).toBe(403);
    }
    const none = await send(world.app, "get", `/api/v1/admin/tenants/${seed.a.id}/management`, {});
    expect(none.status).toBe(401);
    await expectUnchanged(world, before, "ruta de conteos del backoffice");
  });

  it("ninguna ruta de gestion del panel acepta el token del superadmin (audiencia equivocada) y el backoffice no tiene ninguna otra ruta de gestion", async () => {
    const adminManagement = listRoutes(world.buildApp().registry).filter(
      (route) => route.surface === "admin" && /management/.test(route.path),
    );
    expect(adminManagement.map(routeKey)).toEqual(["GET /api/v1/admin/tenants/:id/management"]);
    const routes = listManagementRoutes(world.buildApp().registry);
    for (const route of routes) {
      const res = await send(
        world.app,
        route.method,
        route.path.replace(/:[A-Za-z]+/g, seed.a.contractId),
        bearer(world.superadminToken()),
        route.hasBody ? {} : undefined,
      );
      expect([401, 403], `${routeKey(route)} -> ${String(res.status)}`).toContain(res.status);
    }
  });
});
