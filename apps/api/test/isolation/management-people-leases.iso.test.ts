import { randomUUID } from "node:crypto";
import type { UserRole } from "@smartprop/shared";
import type { Model, ModelStatic } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ContractLineTemplateModel,
  LeaseContractGuarantorModel,
  LeaseContractModel,
  LeaseContractOwnerModel,
  PersonModel,
  PropertyOwnerModel,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import {
  findUngatedManagementRoutes,
  listManagementRoutes,
} from "../../src/modules/management/management.registry.js";
import type { RouteMeta } from "../../src/shared/http/route-registry.js";
import {
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
} from "../../src/shared/tenancy/index.js";
import { countRows, inContext } from "../../test-utils/db-context.js";
import {
  diffSnapshots,
  startIsolationWorld,
  type TenantKey,
} from "../../test-utils/isolation-world.js";
import {
  bearer,
  bothSnapshots,
  expectUnchanged,
  MGMT,
  seedDraftFamily,
  send,
  sqlCode,
  validCbu,
  type DraftFamily,
} from "../../test-utils/management-iso.js";
import { routeKey } from "./engine/cases.js";
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · PERSONAS, TITULARES Y CONTRATOS (GM2-09, D47, D48) · SEC-19 (parcial), SEC-20, SEC-21, SEC-29 y SEC-38 sobre
 * `Person`, `PropertyOwner`, `LeaseContract`, `LeaseContractOwner`, `LeaseContractGuarantor` y `ContractLineTemplate`, mas las FK
 * compuestas de `LedgerAccount.personId` y `contractId` (cierre del hallazgo 8 de GM1). Dos tenants (A y B) con personas, titular,
 * contrato activo, propietario al firmar, garante y cargo sembrados (`seed.ts`) y un borrador completo por tenant (control propio
 * de UPDATE y DELETE).
 *
 * El motor generico de `routes.iso` ya recorre cada ruta con un recurso ajeno (SEC-01). Aca va lo que ese motor no cubre: el
 * catalogo de Postgres, el SQL directo con el `app.tenant_id` del otro tenant, las FK compuestas cruzadas, el guard del ORM, el
 * acceso fuera de un tenant (D47.5, D20), las referencias cruzadas por cuerpo (404 por API), la matriz de permisos por rol GENERADA
 * del registro de rutas y el CBU que un agente no ve.
 *
 * Todo SQL de las pruebas termina en ROLLBACK (`inContext`). Lo que escribe la API por HTTP se limpia o se deja en filas propias
 * de esta suite (cada archivo `*.iso.test.ts` tiene su propio Postgres).
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const TABLES = [
  "Person",
  "PropertyOwner",
  "LeaseContract",
  "LeaseContractOwner",
  "LeaseContractGuarantor",
  "ContractLineTemplate",
] as const;
type Table = (typeof TABLES)[number];

const ORM_MODELS = [
  ["Person", PersonModel],
  ["PropertyOwner", PropertyOwnerModel],
  ["LeaseContract", LeaseContractModel],
  ["LeaseContractOwner", LeaseContractOwnerModel],
  ["LeaseContractGuarantor", LeaseContractGuarantorModel],
  ["ContractLineTemplate", ContractLineTemplateModel],
] as unknown as readonly (readonly [Table, ModelStatic<Model>])[];

/** Un borrador completo por tenant: control propio de UPDATE / DELETE y padre de las referencias cruzadas. */
const draft = {} as Record<TenantKey, DraftFamily>;
beforeAll(async () => {
  draft.a = await seedDraftFamily(migrator, seed.a.id);
  draft.b = await seedDraftFamily(migrator, seed.b.id);
});

/** Fila sembrada (o de borrador) de cada tabla del hito, por tenant. */
const rowOf = (table: Table, key: TenantKey): string =>
  ({
    Person: seed[key].ownerPersonId,
    PropertyOwner: seed[key].propertyOwnerId,
    LeaseContract: draft[key].contractId,
    LeaseContractOwner: draft[key].contractOwnerId,
    LeaseContractGuarantor: draft[key].contractGuarantorId,
    ContractLineTemplate: draft[key].lineTemplateId,
  })[table];

/** UPDATE por id que SI es valido sobre una fila propia (control) y no cambia nada de forma permanente (ROLLBACK). */
const UPDATE_BY_ID: Record<Table, string> = {
  Person: `UPDATE "Person" SET "address" = 'Calle Control 1' WHERE "id" = $1`,
  PropertyOwner: `UPDATE "PropertyOwner" SET "shareBp" = "shareBp" WHERE "id" = $1`,
  LeaseContract: `UPDATE "LeaseContract" SET "dueDay" = 11 WHERE "id" = $1`,
  LeaseContractOwner: `UPDATE "LeaseContractOwner" SET "shareBp" = "shareBp" WHERE "id" = $1`,
  LeaseContractGuarantor: `UPDATE "LeaseContractGuarantor" SET "tenantId" = "tenantId" WHERE "id" = $1`,
  ContractLineTemplate: `UPDATE "ContractLineTemplate" SET "description" = 'Cargo control' WHERE "id" = $1`,
};

/** `Person` no se borra nunca (se archiva o se anonimiza); el resto, solo mientras el contrato es borrador (lo exige un disparador). */
const NO_DELETE: readonly Table[] = ["Person"];

const LEASE_COLUMNS = `"tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount",
  "currentRentAmount","indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp","adminFeeBase"`;
const LEASE_VALUES = `$1,$4,$2,$3,'law27551','2026-01-01','2027-01-01','ARS',1,1,'icl',12,10,0,'owner',0,'rent'`;

/** INSERT valido de cada tabla (un tenant propio, padres propios); `victim` es el tenant que el insert DECLARA en `tenantId`. */
const insertFor: Record<Table, (victim: TenantKey) => [string, unknown[]]> = {
  Person: (v) => [
    `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Persona cruzada',ARRAY['owner'])`,
    [seed[v].id],
  ],
  PropertyOwner: (v) => [
    `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
    [seed[v].id, seed[v].propertyId, draft[v].ownerPersonId],
  ],
  LeaseContract: (v) => [
    `INSERT INTO "LeaseContract" (${LEASE_COLUMNS}) VALUES (${LEASE_VALUES})`,
    [seed[v].id, seed[v].propertyId, seed[v].lesseePersonId, 90],
  ],
  LeaseContractOwner: (v) => [
    `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
    [seed[v].id, draft[v].contractId, seed[v].ownerPersonId],
  ],
  LeaseContractGuarantor: (v) => [
    `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId") VALUES ($1,$2,$3)`,
    [seed[v].id, draft[v].contractId, seed[v].guarantorPersonId],
  ],
  ContractLineTemplate: (v) => [
    `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod")
     VALUES ($1,$2,'expenses','Cargo cruzado',null,'2026-01-01')`,
    [seed[v].id, draft[v].contractId],
  ],
};

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · catalogo de Postgres: personas, titulares y contratos", () => {
  it("la siembra les da filas a las seis tablas en AMBOS tenants (si no, las pruebas de abajo serian vacuas)", async () => {
    for (const table of TABLES) {
      for (const key of ["a", "b"] as const) {
        const n = await countRows(migrator, table, `"tenantId" = '${seed[key].id}'`);
        expect(n, `${table} de ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("tenantId NOT NULL, RLS ENABLE + FORCE y UNA sola politica `tenant_isolation`, sin nada para superadmin ni system", async () => {
    for (const table of TABLES) {
      const column = await migrator.query<{ is_nullable: string }>(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name = $1 AND column_name = 'tenantId'`,
        [table],
      );
      expect(column.rows[0]?.is_nullable, `${table}.tenantId`).toBe("NO");
      const flags = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1 AND relkind = 'r'`,
        [table],
      );
      expect(flags.rows[0], table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const policies = await migrator.query<{
        policyname: string;
        cmd: string;
        qual: string | null;
        with_check: string | null;
      }>(`SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = $1`, [table]);
      expect(
        policies.rows.map((p) => p.policyname),
        `${table}: politicas`,
      ).toEqual(["tenant_isolation"]);
      for (const policy of policies.rows) {
        expect(policy.cmd, `${table}: comando`).toBe("ALL");
        const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
        // La condicion exige el tenant de la sesion Y `app.role` vacio: ni superadmin ni system caben.
        expect(text, `${table}.${policy.policyname}`).toContain("app.tenant_id");
        expect(text, `${table}.${policy.policyname}`).toContain("app.role");
        expect(text, `${table}.${policy.policyname}`).not.toMatch(/'superadmin'|'system'/);
        expect(policy.with_check, `${table}: WITH CHECK`).not.toBeNull();
      }
    }
  });

  it("estan en el MODEL_REGISTRY como `tenant-column`, sin ningun permiso fuera de un tenant (D20, D47.5)", () => {
    for (const table of TABLES) {
      const entry = MODEL_REGISTRY[table];
      expect(entry.scope, table).toBe("tenant-column");
      for (const flag of [
        "superadminRead",
        "nullInsert",
        "superadminAuditInsert",
        "superadminAuditUpdate",
        "superadminWrite",
        "superadminInsertTypes",
        "superadminRowUpdate",
        "superadminSelf",
        "globalRls",
      ] as const) {
        expect(entry[flag as keyof typeof entry], `${table}.${flag}`).toBeUndefined();
      }
    }
  });

  it("los privilegios del rol app son EXACTOS contra el MODEL_REGISTRY (Person sin DELETE; ninguna con TRUNCATE, REFERENCES ni TRIGGER)", async () => {
    for (const table of TABLES) {
      const granted = (
        await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee = 'app'`,
          [table],
        )
      ).rows
        .map((r) => r.privilege_type)
        .sort();
      const expected = (MODEL_REGISTRY[table] as { appPrivileges?: readonly string[] })
        .appPrivileges ?? ["SELECT", "INSERT", "UPDATE", "DELETE"];
      expect(granted, `${table}: privilegios del rol app`).toEqual([...expected].sort());
    }
    expect(MODEL_REGISTRY.Person.appPrivileges).toEqual(["SELECT", "INSERT", "UPDATE"]);
  });

  it("`readonly` no tiene ningun privilegio sobre las seis tablas", async () => {
    for (const relation of TABLES) {
      const { rows } = await migrator.query<{ select: boolean; insert: boolean; update: boolean }>(
        `SELECT has_table_privilege('readonly', format('%I', $1::text), 'SELECT') AS "select",
                has_table_privilege('readonly', format('%I', $1::text), 'INSERT') AS "insert",
                has_table_privilege('readonly', format('%I', $1::text), 'UPDATE') AS "update"`,
        [relation],
      );
      expect(rows[0], relation).toEqual({ select: false, insert: false, update: false });
    }
  });

  const GIN_INDEXES = ["Person_nameNorm_trgm_idx", "Person_roles_idx"];

  it("todo indice propio empieza por tenantId (salvo la clave `(id, ..., tenantId)` que usan las FK compuestas)", async () => {
    const { rows } = await migrator.query<{
      table: string;
      index: string;
      first: string;
      def: string;
    }>(
      `SELECT c.relname AS "table", i.relname AS "index", a.attname AS first, pg_get_indexdef(x.indexrelid) AS def
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = x.indkey[0]
        WHERE c.relname = ANY($1) AND NOT x.indisprimary`,
      [[...TABLES]],
    );
    expect(rows.length).toBeGreaterThan(TABLES.length);
    for (const row of rows) {
      if (row.first === "tenantId") continue;
      // Excepcion de diseño: los dos indices GIN de `Person` (nombre normalizado para la busqueda difusa y roles); GIN no admite una
      // columna `uuid` como prefijo sin `btree_gin` y toda consulta filtra tambien por tenant (RLS).
      if (GIN_INDEXES.includes(row.index)) {
        expect(row.def, `${row.table}: ${row.index}`).toMatch(/USING gin /);
        continue;
      }
      expect(row.index, `${row.table}: indice que no empieza por tenantId`).toMatch(
        /_id(_[A-Za-z]+)*_tenantId_key$/,
      );
    }
    for (const table of TABLES) {
      expect(
        rows.some((r) => r.table === table && r.first === "tenantId"),
        `${table}: al menos un indice por tenantId`,
      ).toBe(true);
    }
  });

  it("las funciones de las tablas del hito NO son SECURITY DEFINER, tienen `search_path` fijo y sus disparadores quedan en ENABLE ALWAYS", async () => {
    const functions = await migrator.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
    }>(`SELECT proname, prosecdef, proconfig FROM pg_proc WHERE proname = ANY($1)`, [
      [
        "management_person_role_check",
        "property_owner_share_check",
        "lease_contract_owner_share_check",
        "lease_contract_owners_complete_check",
        "lease_contract_guard",
        "lease_contract_child_guard",
      ],
    ]);
    expect(functions.rows.length).toBe(6);
    for (const fn of functions.rows) {
      expect(fn.prosecdef, `${fn.proname}: SECURITY DEFINER`).toBe(false);
      expect(
        fn.proconfig?.some((c) => c.startsWith("search_path=")),
        `${fn.proname}: search_path`,
      ).toBe(true);
    }
    // D20 ampliada: las unicas SECURITY DEFINER del esquema siguen siendo las cinco de busqueda puntual.
    const definers = await migrator.query<{ proname: string }>(
      `SELECT proname FROM pg_proc WHERE prosecdef AND pronamespace = 'public'::regnamespace ORDER BY 1`,
    );
    expect(definers.rows.map((r) => r.proname)).toEqual([
      "auth_lookup_invitation",
      "auth_lookup_password_reset",
      "auth_lookup_refresh_token",
      "auth_lookup_user_by_email",
      "site_lookup_key",
    ]);
    const triggers = await migrator.query<{ tgrelid: string; tgname: string; tgenabled: string }>(
      `SELECT c.relname AS tgrelid, t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1)`,
      [[...TABLES]],
    );
    expect(triggers.rows.length).toBeGreaterThanOrEqual(10);
    for (const trigger of triggers.rows) {
      expect(trigger.tgenabled, `${trigger.tgrelid}.${trigger.tgname}`).toBe("A");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-10 / SEC-20 · el tenant B no lee ni escribe filas de A por SQL con app.tenant_id de B (y viceversa)", () => {
  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    describe(`con app.tenant_id de ${mine.toUpperCase()}`, () => {
      it(`SELECT: solo ve filas propias (y todas las propias), nunca una de ${theirs.toUpperCase()}`, async () => {
        for (const table of TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const { rows } = await c.query<{ tenantId: string }>(
              `SELECT "tenantId" FROM "${table}"`,
            );
            expect(rows.length, `${table}: filas visibles`).toBe(
              await countRows(migrator, table, `"tenantId" = '${seed[mine].id}'`),
            );
            expect(
              rows.every((row) => row.tenantId === seed[mine].id),
              `${table}: solo del tenant ${mine}`,
            ).toBe(true);
            expect(
              await countRows(c, table, `"tenantId" = '${seed[theirs].id}'`),
              `${table} ajeno`,
            ).toBe(0);
          });
        }
      });

      it("SELECT por ID de una fila ajena (y por las columnas que la nombran): 0 filas", async () => {
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          for (const table of TABLES) {
            expect(await countRows(c, table, `"id" = '${rowOf(table, theirs)}'`), table).toBe(0);
          }
          const foreign = seed[theirs];
          expect(
            await countRows(c, "LeaseContract", `"propertyId" = '${foreign.propertyId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "LeaseContractOwner", `"contractId" = '${foreign.contractId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "PropertyOwner", `"personId" = '${foreign.ownerPersonId}'`),
          ).toBe(0);
          // Un dato personal (nombre, documento, CBU) no se encuentra buscandolo por su valor.
          expect(await countRows(c, "Person", `"name" = '${foreign.ownerPersonName}'`)).toBe(0);
          expect(
            await countRows(c, "Person", `"documentNumber" = '${foreign.ownerPersonDocument}'`),
          ).toBe(0);
          expect(await countRows(c, "Person", `"cbu" = '${foreign.ownerPersonCbu}'`)).toBe(0);
          expect(
            await countRows(
              c,
              "ContractLineTemplate",
              `"description" = '${foreign.lineTemplateDescription}'`,
            ),
          ).toBe(0);
        });
      });

      it("INSERT con el tenantId del otro: 42501 (WITH CHECK) y ninguna fila nueva", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          const [sql, params] = insertFor[table](theirs);
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(sql, params)), `${table}: INSERT cruzado`).toBe("42501");
          });
        }
        await expectUnchanged(world, before, "INSERT cruzado");
      });

      it("control: el mismo INSERT con el tenant propio SI funciona (las filas de arriba no se rechazaron por un error de la prueba)", async () => {
        for (const table of TABLES) {
          const [sql, params] = insertFor[table](mine);
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            // `PropertyOwner` sumaria 200 % al COMMIT (diferido): la prueba termina en ROLLBACK y no llega a ese control.
            expect(await sqlCode(c.query(sql, params)), `${table}: INSERT propio`).toBeUndefined();
          });
        }
      });

      it("UPDATE de una fila ajena: 0 filas; con el tenant propio SI cambia (control); mover una fila al otro tenant: rechazado", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const foreign = await c.query(UPDATE_BY_ID[table], [rowOf(table, theirs)]);
            expect(foreign.rowCount, `${table}: UPDATE ajeno`).toBe(0);
            const own = await c.query(UPDATE_BY_ID[table], [rowOf(table, mine)]);
            expect(own.rowCount, `${table}: UPDATE propio`).toBe(1);
          });
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const code = await sqlCode(
              c.query(`UPDATE "${table}" SET "tenantId" = $2 WHERE "id" = $1`, [
                rowOf(table, mine),
                seed[theirs].id,
              ]),
            );
            // 42501: la politica en la fila nueva. 23514: el disparador de columnas inmutables (corre antes).
            expect(["42501", "23514"], `${table}: mover de tenant (${String(code)})`).toContain(
              code,
            );
          });
        }
        await expectUnchanged(world, before, "UPDATE cruzado");
      });

      it("DELETE: Person no se borra (42501); en el resto una fila ajena da 0 filas y la propia SI se borra (borrador); TRUNCATE: 42501", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          if (NO_DELETE.includes(table)) {
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              expect(await sqlCode(c.query(`DELETE FROM "${table}"`)), `${table}: DELETE`).toBe(
                "42501",
              );
            });
          } else {
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              const foreign = await c.query(`DELETE FROM "${table}" WHERE "id" = $1`, [
                rowOf(table, theirs),
              ]);
              expect(foreign.rowCount, `${table}: DELETE ajeno`).toBe(0);
            });
            const own = table === "PropertyOwner" ? seed[mine].propertyOwnerId : rowOf(table, mine);
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              const res = await c.query(`DELETE FROM "${table}" WHERE "id" = $1`, [own]);
              expect(res.rowCount, `${table}: DELETE propio`).toBe(1);
            });
          }
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${table}: TRUNCATE`).toBe(
              "42501",
            );
          });
        }
        await expectUnchanged(world, before, "DELETE/TRUNCATE");
      });
    });
  }

  it("SEC-10 · sin app.tenant_id (o vacio) el rol app no ve ninguna fila de las seis tablas ni escribe", async () => {
    for (const table of TABLES) {
      for (const ctx of [null, { tenantId: "" }]) {
        await inContext(appClient, ctx, async (c) => {
          expect(await countRows(c, table), `${table} ${JSON.stringify(ctx)}`).toBe(0);
        });
      }
      const [sql, params] = insertFor[table]("a");
      await inContext(appClient, null, async (c) => {
        expect(await sqlCode(c.query(sql, params)), `${table}: INSERT sin tenant`).toBe("42501");
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-21 · FK compuestas `(id, tenantId)`: ninguna fila de un tenant apunta a una del otro", () => {
  /** Referencias cruzadas por SQL: el insert declara el tenant propio y nombra un padre del otro tenant → 23503 (no 42501). */
  type Cross = [
    name: string,
    constraint: string,
    build: (mine: TenantKey, theirs: TenantKey) => [string, unknown[]],
  ];
  const crosses: Cross[] = [
    [
      "PropertyOwner → persona ajena",
      "PropertyOwner_person_fkey",
      (m, t) => [
        `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [seed[m].id, seed[m].propertyId, seed[t].ownerPersonId],
      ],
    ],
    [
      "PropertyOwner → inmueble ajeno",
      "PropertyOwner_property_fkey",
      (m, t) => [
        `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [seed[m].id, seed[t].propertyId, seed[m].ownerPersonId],
      ],
    ],
    [
      "Person → contacto ajeno",
      "Person_contact_fkey",
      (m, t) => [
        `INSERT INTO "Person" ("tenantId","kind","name","roles","contactId") VALUES ($1,'natural','x',ARRAY['owner'],$2)`,
        [seed[m].id, seed[t].contactId],
      ],
    ],
    [
      "LeaseContract → inquilino ajeno",
      "LeaseContract_lessee_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContract" (${LEASE_COLUMNS}) VALUES (${LEASE_VALUES})`,
        [seed[m].id, seed[m].propertyId, seed[t].lesseePersonId, 91],
      ],
    ],
    [
      "LeaseContract → inmueble ajeno",
      "LeaseContract_property_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContract" (${LEASE_COLUMNS}) VALUES (${LEASE_VALUES})`,
        [seed[m].id, seed[t].propertyId, seed[m].lesseePersonId, 92],
      ],
    ],
    [
      "LeaseContract → contrato anterior ajeno",
      "LeaseContract_previous_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContract" (${LEASE_COLUMNS},"previousContractId") VALUES (${LEASE_VALUES},$5)`,
        [seed[m].id, seed[m].propertyId, seed[m].lesseePersonId, 93, seed[t].contractId],
      ],
    ],
    [
      "LeaseContractOwner → contrato ajeno",
      "LeaseContractOwner_contract_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [seed[m].id, draft[t].contractId, seed[m].ownerPersonId],
      ],
    ],
    [
      "LeaseContractOwner → persona ajena",
      "LeaseContractOwner_person_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [seed[m].id, draft[m].contractId, seed[t].ownerPersonId],
      ],
    ],
    [
      "LeaseContractGuarantor → contrato ajeno",
      "LeaseContractGuarantor_contract_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId") VALUES ($1,$2,$3)`,
        [seed[m].id, draft[t].contractId, seed[m].guarantorPersonId],
      ],
    ],
    [
      "LeaseContractGuarantor → persona ajena",
      "LeaseContractGuarantor_person_fkey",
      (m, t) => [
        `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId") VALUES ($1,$2,$3)`,
        [seed[m].id, draft[m].contractId, seed[t].guarantorPersonId],
      ],
    ],
    [
      "ContractLineTemplate → contrato ajeno",
      "ContractLineTemplate_contract_fkey",
      (m, t) => [
        `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod")
         VALUES ($1,$2,'expenses','x',null,'2026-01-01')`,
        [seed[m].id, draft[t].contractId],
      ],
    ],
    [
      "LedgerAccount.personId → persona ajena (cierre del hallazgo 8 de GM1)",
      "LedgerAccount_person_fkey",
      (m, t) => [
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId")
         VALUES ($1,'2.1','liability','credit','ARS',$2)`,
        [seed[m].id, seed[t].ownerPersonId],
      ],
    ],
    [
      "LedgerAccount.contractId → contrato ajeno (cierre del hallazgo 8 de GM1)",
      "LedgerAccount_contract_fkey",
      (m, t) => [
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","contractId")
         VALUES ($1,'1.4','asset','debit','ARS',$2)`,
        [seed[m].id, seed[t].contractId],
      ],
    ],
  ];

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`con app.tenant_id de ${mine.toUpperCase()}: las ${crosses.length} referencias cruzadas a ${theirs.toUpperCase()} dan 23503 con su constraint y no dejan filas`, async () => {
      const before = await bothSnapshots(world);
      for (const [name, constraint, build] of crosses) {
        const [sql, params] = build(mine, theirs);
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          let caught: { code?: string; constraint?: string } | undefined;
          try {
            await c.query(sql, params);
          } catch (error) {
            caught = error as { code?: string; constraint?: string };
          }
          expect(caught?.code, name).toBe("23503");
          expect(caught?.constraint, name).toBe(constraint);
        });
      }
      await expectUnchanged(world, before, "referencias cruzadas");
    });

    it(`control con ${mine.toUpperCase()}: las mismas referencias hacia filas PROPIAS SI se aceptan`, async () => {
      const own: [string, string, unknown[]][] = [
        [
          "LedgerAccount.personId propio",
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId") VALUES ($1,'2.1','liability','credit','ARS',$2)`,
          [seed[mine].id, seed[mine].ownerPersonId],
        ],
        [
          "LedgerAccount.contractId propio",
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","contractId") VALUES ($1,'1.4','asset','debit','ARS',$2)`,
          [seed[mine].id, seed[mine].contractId],
        ],
        [
          "Person.contactId propio",
          `INSERT INTO "Person" ("tenantId","kind","name","roles","contactId") VALUES ($1,'natural','x',ARRAY['owner'],$2)`,
          [seed[mine].id, seed[mine].contactId],
        ],
        [
          "ContractLineTemplate propio",
          `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod") VALUES ($1,$2,'expenses','x',null,'2026-01-01')`,
          [seed[mine].id, draft[mine].contractId],
        ],
      ];
      for (const [name, sql, params] of own) {
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect(await sqlCode(c.query(sql, params)), name).toBeUndefined();
        });
      }
    });
  }

  it("la FK compuesta impide tambien borrar al padre mientras el hijo lo nombra y el borrado de un contrato en borrador arrastra solo a SUS hijos", async () => {
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      const children = async (id: string) =>
        (await countRows(c, "LeaseContractOwner", `"contractId" = '${id}'`)) +
        (await countRows(c, "LeaseContractGuarantor", `"contractId" = '${id}'`)) +
        (await countRows(c, "ContractLineTemplate", `"contractId" = '${id}'`));
      expect(await children(draft.a.contractId)).toBe(3);
      await c.query(`DELETE FROM "LeaseContract" WHERE "id" = $1`, [draft.a.contractId]);
      expect(await children(draft.a.contractId)).toBe(0);
    });
    expect(
      await countRows(migrator, "LeaseContractOwner", `"contractId" = '${draft.b.contractId}'`),
    ).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · el guard del ORM en los modelos del hito", () => {
  it("una consulta sin tenantId, o con el de otro tenant, lanza TenantGuardError (lectura, conteo, update, create y destroy)", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      for (const [name, model] of ORM_MODELS) {
        await expect(model.findAll({}), `${name}: findAll sin tenantId`).rejects.toBeInstanceOf(
          TenantGuardError,
        );
        await expect(
          model.findAll({ where: { tenantId: seed.b.id } }),
          `${name}: findAll de B`,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(model.count({}), `${name}: count sin tenantId`).rejects.toBeInstanceOf(
          TenantGuardError,
        );
        await expect(
          model.findOne({ where: { tenantId: seed.b.id } }),
          `${name}: findOne de B`,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(
          model.destroy({ where: {} }),
          `${name}: destroy sin tenantId`,
        ).rejects.toBeInstanceOf(TenantGuardError);
      }
      await expect(
        PersonModel.update({ address: "x" }, { where: { id: seed.b.ownerPersonId } }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        PersonModel.create({
          tenantId: seed.b.id,
          kind: "natural",
          name: "Cruzada",
          roles: ["owner"],
        }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        PropertyOwnerModel.update({ shareBp: 5000 }, { where: { id: seed.b.propertyOwnerId } }),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  it("con su tenantId, cada tenant recupera todas sus filas y solo las suyas", async () => {
    for (const key of ["a", "b"] as const) {
      await withTenantContext(world.sequelize, seed[key].id, async () => {
        for (const [name, model] of ORM_MODELS) {
          const rows = await model.findAll({ where: { tenantId: seed[key].id } });
          expect(rows.length, `${name} de ${key}`).toBe(
            await countRows(migrator, name, `"tenantId" = '${seed[key].id}'`),
          );
          expect(
            rows.every((r) => r.get("tenantId") === seed[key].id),
            name,
          ).toBe(true);
        }
      });
    }
  });

  it("fuera de un contexto no hay consulta posible", async () => {
    for (const [name, model] of ORM_MODELS) {
      await expect(model.findAll({ where: { tenantId: seed.a.id } }), name).rejects.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-19 (parcial) / D20 / D47.5 · el superadmin y `system` no leen ni escriben personas, titulares ni contratos", () => {
  const contexts = [
    { name: "superadmin", ctx: { role: "superadmin" as const } },
    { name: "superadmin + tenant_id", ctx: { role: "superadmin" as const, tenantId: seed.a.id } },
    {
      name: "superadmin + audit_tenant_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id },
    },
    {
      name: "superadmin + audit_tenant_id + user_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id, userId: seed.superadminId },
    },
    { name: "system", ctx: { role: "system" as const } },
    { name: "system + tenant_id", ctx: { role: "system" as const, tenantId: seed.a.id } },
  ];

  it("0 filas en las seis tablas, aunque A y B tengan datos", async () => {
    for (const { name, ctx } of contexts) {
      await inContext(appClient, ctx, async (c) => {
        for (const table of TABLES) {
          expect(await countRows(c, table), `${table} visible para ${name}`).toBe(0);
        }
      });
    }
  });

  it("no pueden insertar (42501), ni actualizar (42501 o 0 filas), ni borrar, ni vaciar; B y A quedan igual", async () => {
    const before = await bothSnapshots(world);
    for (const role of ["superadmin", "system"] as const) {
      const ctx = { role, tenantId: seed.a.id };
      for (const table of TABLES) {
        const [sql, params] = insertFor[table]("a");
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(sql, params)), `${role}: INSERT ${table}`).toBe("42501");
        });
        await inContext(appClient, ctx, async (c) => {
          const outcome = await c
            .query(UPDATE_BY_ID[table], [rowOf(table, "a")])
            .then((r) => `filas:${String(r.rowCount)}`)
            .catch((e: { code?: string }) => e.code);
          expect(["filas:0", "42501"], `${role}: UPDATE ${table} -> ${String(outcome)}`).toContain(
            outcome,
          );
        });
        await inContext(appClient, ctx, async (c) => {
          const outcome = await c
            .query(`DELETE FROM "${table}"`)
            .then((r) => `filas:${String(r.rowCount)}`)
            .catch((e: { code?: string }) => e.code);
          expect(["filas:0", "42501"], `${role}: DELETE ${table} -> ${String(outcome)}`).toContain(
            outcome,
          );
        });
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${role}: TRUNCATE ${table}`).toBe(
            "42501",
          );
        });
      }
    }
    await expectUnchanged(world, before, "superadmin y system");
  });

  it("el guard del ORM los frena antes de llegar a la base: ningun modelo del hito se abre con system ni con superadmin", async () => {
    for (const [name, model] of ORM_MODELS) {
      await expect(
        withSystemContext(world.sequelize, () => model.findAll({ where: { tenantId: seed.a.id } })),
        `system · ${name}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        withSuperadminContext(world.sequelize, () =>
          model.findAll({ where: { tenantId: seed.a.id } }),
        ),
        `superadmin · ${name}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
    }
  });

  it("las rutas de personas, titulares y contratos no atienden al superadmin (surface panel): 401/403 y ni un dato de A ni de B", async () => {
    const token = world.superadminToken();
    const routes = listManagementRoutes(world.buildApp().registry).filter((r) =>
      /\/(people|properties|contracts)(\/|$)/.test(r.path),
    );
    expect(routes.length).toBeGreaterThanOrEqual(20);
    for (const route of routes) {
      const url = urlFor(route, "a");
      const res = await send(
        world.app,
        route.method,
        url,
        bearer(token),
        route.hasBody ? {} : undefined,
      );
      expect([401, 403], `${routeKey(route)} -> ${String(res.status)}`).toContain(res.status);
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text, routeKey(route)).not.toContain(marker);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
type Role = Extract<UserRole, "owner" | "admin" | "agent">;
const ROLES: readonly Role[] = ["owner", "admin", "agent"];

/** Id de un recurso de un tenant segun el modelo que la ruta declara en `resource` (un modelo sin fila aca hace fallar la suite). */
function resourceId(model: string, key: TenantKey): string {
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
function urlFor(route: RouteMeta, key: TenantKey, missing = false): string {
  let url = route.path;
  for (const resource of route.resources) {
    const id = missing ? randomUUID() : resourceId(resource.model, key);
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
const ROUTE_BODIES: Record<string, unknown> = {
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
const IDEMPOTENT_ROUTES: ReadonlySet<string> = new Set([`POST ${MGMT}/settlements/:id/pay`]);
const idempotencyHeader = (key: string): Record<string, string> =>
  IDEMPOTENT_ROUTES.has(key) ? { "Idempotency-Key": "iso-gm5-04-matrix-key" } : {};
// --- fin GM5-04 ---

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-01 / SEC-21 · recurso ajeno = 404 identico a uno inexistente, por rol, y referencias cruzadas por cuerpo", () => {
  const idRoutes = () =>
    listManagementRoutes(world.buildApp().registry).filter(
      (r) => r.resources.length > 0 && /\/(people|properties|contracts)\//.test(r.path),
    );

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`cada ruta con :id: lo de ${theirs.toUpperCase()} pedido por ${mine.toUpperCase()} (owner, admin y agent donde el diseño lo admite) da el MISMO 404 que un ID inexistente y B no cambia`, async () => {
      const routes = idRoutes();
      expect(routes.length).toBeGreaterThanOrEqual(15);
      // --- GM4-06 --- las rutas de cobranza del agente (`GET /contracts/:id/debt`) piden `agentsCanCollect`: se prueba ACTIVADO
      // para que llegue al recurso y el ajeno de 404 (el 403 sin la opcion tiene su prueba mas abajo).
      await setAgentsCanCollect(true);
      // --- fin GM4-06 ---
      const before = await bothSnapshots(world);
      for (const route of routes) {
        const key = routeKey(route);
        const short = key.replace(`${MGMT}`, "").replace("/api/v1", "");
        const body = ROUTE_BODIES[short];
        for (const role of DESIGN_ROLES[key] ?? []) {
          const headers = {
            ...bearer(world.panelToken(mine, role)),
            "x-tenant-id": seed[theirs].id,
          };
          const foreign = await send(world.app, route.method, urlFor(route, theirs), headers, body);
          const missing = await send(
            world.app,
            route.method,
            urlFor(route, theirs, true),
            headers,
            body,
          );
          expect(foreign.status, `${key} (${role}) con recurso ajeno`).toBe(404);
          expect(missing.status, `${key} (${role}) con recurso inexistente`).toBe(404);
          expect(foreign.body, `${key} (${role}): cuerpo distinguible`).toEqual(missing.body);
          for (const marker of tenantMarkers(world, theirs)) {
            expect(foreign.text, `${key} (${role}) filtra ${marker}`).not.toContain(marker);
          }
        }
      }
      await expectUnchanged(world, before, "404 de recurso ajeno");
      await setAgentsCanCollect(false); // GM4-06
    });
  }

  it("un token de A con el tid de B no abre el contrato ni la persona de B, ni los de A (y B no cambia)", async () => {
    const before = await bothSnapshots(world);
    const forged = bearer(world.forgedTenantToken("a", "b"));
    for (const path of [
      `${MGMT}/contracts/${seed.b.contractId}`,
      `${MGMT}/contracts/${seed.a.contractId}`,
      `${MGMT}/people/${seed.b.ownerPersonId}`,
      `${MGMT}/people/${seed.a.ownerPersonId}`,
    ]) {
      const res = await send(world.app, "get", path, forged);
      expect([401, 403, 404], `token manipulado ${path} -> ${String(res.status)}`).toContain(
        res.status,
      );
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text).not.toContain(marker);
      }
    }
    await expectUnchanged(world, before, "token manipulado");
  });

  it("los listados traen solo lo propio y los filtros por id ajeno no devuelven nada (personas, inmuebles administrados y contratos)", async () => {
    for (const [mine, theirs] of [
      ["a", "b"],
      ["b", "a"],
    ] as const) {
      const headers = bearer(world.panelToken(mine, "owner"));
      for (const path of [
        `${MGMT}/people`,
        `${MGMT}/people?q=${encodeURIComponent(seed[theirs].ownerPersonName)}`,
        `${MGMT}/properties/managed`,
        `${MGMT}/contracts`,
        `${MGMT}/contracts?propertyId=${seed[theirs].propertyId}`,
        `${MGMT}/contracts?lesseeId=${seed[theirs].lesseePersonId}`,
      ]) {
        const res = await send(world.app, "get", path, headers);
        expect(res.status, path).toBe(200);
        for (const marker of tenantMarkers(world, theirs)) {
          expect(res.text, `${path} filtra ${marker}`).not.toContain(marker);
        }
      }
      const own = await send(world.app, "get", `${MGMT}/people`, headers);
      expect(own.text).toContain(seed[mine].ownerPersonName);
      const contracts = await send(world.app, "get", `${MGMT}/contracts`, headers);
      expect(contracts.text).toContain(seed[mine].contractId);
      const byForeignProperty = await send(
        world.app,
        "get",
        `${MGMT}/contracts?propertyId=${seed[theirs].propertyId}`,
        headers,
      );
      expect(byForeignProperty.body.data.total).toBe(0);
    }
  });

  describe("SEC-21 · un cuerpo que nombra un recurso del otro tenant da 404 y B no cambia (control: con uno propio funciona)", () => {
    const validContract = (propertyId: string, lesseeId: string, extra: object = {}) => ({
      propertyId,
      lesseeId,
      regime: "dnu70_2023",
      startDate: "2027-01-01",
      endDate: "2029-01-01",
      currency: "ARS",
      baseRentAmount: 100000,
      indexType: "icl",
      adjustEveryMonths: 6,
      dueDay: 10,
      ...extra,
    });

    for (const [mine, theirs] of [
      ["a", "b"],
      ["b", "a"],
    ] as const) {
      it(`${mine.toUpperCase()} nombra a ${theirs.toUpperCase()} en el alta y la edicion del contrato, en los reemplazos y en los titulares`, async () => {
        const token = bearer(world.panelToken(mine, "owner"));
        const own = seed[mine];
        const foreign = seed[theirs];
        const before = await bothSnapshots(world);

        const attempts: [string, string, string, unknown][] = [
          [
            "alta con inquilino ajeno",
            "post",
            `${MGMT}/contracts`,
            validContract(own.propertyId, foreign.lesseePersonId),
          ],
          [
            "alta con inmueble ajeno",
            "post",
            `${MGMT}/contracts`,
            validContract(foreign.propertyId, own.lesseePersonId),
          ],
          [
            "alta con contrato anterior ajeno",
            "post",
            `${MGMT}/contracts`,
            validContract(own.propertyId, own.lesseePersonId, {
              previousContractId: foreign.contractId,
            }),
          ],
          [
            "alta con garante ajeno",
            "post",
            `${MGMT}/contracts`,
            validContract(own.propertyId, own.lesseePersonId, {
              guarantorIds: [foreign.guarantorPersonId],
            }),
          ],
          [
            "edicion con inquilino ajeno",
            "put",
            `${MGMT}/contracts/${draft[mine].contractId}`,
            { lesseeId: foreign.lesseePersonId },
          ],
          [
            "edicion con contrato anterior ajeno",
            "put",
            `${MGMT}/contracts/${draft[mine].contractId}`,
            { previousContractId: foreign.contractId },
          ],
          [
            "propietario al firmar ajeno",
            "put",
            `${MGMT}/contracts/${draft[mine].contractId}/owners`,
            { owners: [{ personId: foreign.ownerPersonId, shareBp: 10000 }] },
          ],
          [
            "garante ajeno",
            "put",
            `${MGMT}/contracts/${draft[mine].contractId}/guarantors`,
            { guarantors: [{ personId: foreign.guarantorPersonId }] },
          ],
          [
            "titular del inmueble ajeno",
            "put",
            `${MGMT}/properties/${own.propertyId}/owners`,
            { owners: [{ personId: foreign.ownerPersonId, shareBp: 10000 }] },
          ],
          [
            "titular de un inmueble ajeno",
            "put",
            `${MGMT}/properties/${foreign.propertyId}/owners`,
            { owners: [{ personId: own.ownerPersonId, shareBp: 10000 }] },
          ],
          [
            "convertir un contacto ajeno",
            "post",
            `${MGMT}/people/from-contact/${foreign.contactId}`,
            { roles: ["lessee"] },
          ],
        ];
        for (const [name, method, url, body] of attempts) {
          const res = await send(world.app, method, url, token, body);
          expect(res.status, `${name}: ${res.text}`).toBe(404);
          for (const marker of tenantMarkers(world, theirs))
            expect(res.text, name).not.toContain(marker);
        }
        await expectUnchanged(world, before, "referencias cruzadas por API");

        // Control: con recursos PROPIOS el alta funciona (el 404 de arriba no es una ruta rota). Se borra el borrador al terminar.
        const created = await send(
          world.app,
          "post",
          `${MGMT}/contracts`,
          token,
          validContract(own.propertyId, own.lesseePersonId),
        );
        expect(created.status, created.text).toBe(201);
        const removed = await send(
          world.app,
          "delete",
          `${MGMT}/contracts/${created.body.data.id}`,
          token,
        );
        expect(removed.status).toBe(204);
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
/**
 * MATRIZ DE PERMISOS (SEC-29) · roles que el DISEÑO admite en cada ruta de gestion: `docs/arquitectura.md` «Gestion» (tablas de
 * rutas) y «Permisos por rol». Se escribe a mano a proposito: es la fuente que se compara con el codigo, no una copia suya.
 * La suite se GENERA del registro REAL de rutas: una ruta sin fila aca (o una fila sin ruta) hace fallar la suite.
 */
const O: Role = "owner";
const A: Role = "admin";
const G: Role = "agent";
const DESIGN_ROLES: Record<string, readonly Role[]> = {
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
const AGENT_COLLECT_ROUTES: readonly string[] = [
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

async function setAgentsCanCollect(value: boolean): Promise<void> {
  for (const tenantId of [seed.a.id, seed.b.id]) {
    await world.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId","agentsCanCollect") VALUES ($1, $2)
       ON CONFLICT ("tenantId") DO UPDATE SET "agentsCanCollect" = $2`,
      [tenantId, value],
    );
  }
}

describe("SEC-29 · matriz de permisos por rol GENERADA del registro de rutas de gestion (cada ruta × owner, admin, agent)", () => {
  const registry = world.buildApp().registry;
  const routes = listManagementRoutes(registry);

  it("el registro REAL y la tabla de diseño coinciden ruta por ruta (ninguna ruta sin fila, ninguna fila sin ruta) y la cadena de L01 esta completa", () => {
    const real = routes.map(routeKey).sort();
    expect(real.length, "una matriz sin rutas no prueba nada").toBeGreaterThanOrEqual(30);
    expect(real).toEqual(Object.keys(DESIGN_ROLES).sort());
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
    for (const route of routes) {
      expect(route.surface, routeKey(route)).toBe("panel");
      expect(route.subscription, routeKey(route)).toBe("required");
      // Ni el diseño ni el codigo permiten ROLES ajenos al panel de la inmobiliaria.
      for (const role of route.roles) expect(ROLES, routeKey(route)).toContain(role);
    }
  });

  it("los roles que el CODIGO admite coinciden con el diseño, ruta por ruta", () => {
    const diffs: string[] = [];
    for (const route of routes) {
      const key = routeKey(route);
      const design = new Set<Role>(DESIGN_ROLES[key]);
      const actual = new Set<Role>(route.roles as readonly Role[]);
      for (const role of ROLES) {
        if (design.has(role) !== actual.has(role)) {
          diffs.push(
            `${key} · ${role}: el diseño ${design.has(role) ? "lo admite" : "no lo admite"}, el codigo ${actual.has(role) ? "lo admite" : "no lo admite"}`,
          );
        }
      }
    }
    expect(diffs).toEqual([]);
  });

  it("sin token o con un token invalido: 401 en TODA ruta; con el del superadmin: 401/403", async () => {
    for (const route of routes) {
      const url = urlFor(route, "a");
      for (const headers of [{}, bearer("no-es-un-token"), bearer(world.superadminToken())]) {
        const res = await send(
          world.app,
          route.method,
          url,
          headers,
          route.hasBody ? {} : undefined,
        );
        expect([401, 403], `${routeKey(route)} -> ${String(res.status)}`).toContain(res.status);
      }
    }
  });

  for (const role of ROLES) {
    it(`rol ${role}: 403 FORBIDDEN donde el diseño no lo admite (sin tocar nada); donde lo admite, la ruta lo deja pasar al recurso`, async () => {
      // Las rutas de cobro del agente dependen de `agentsCanCollect`: la matriz lo prueba ACTIVADO (asi llega al recurso y
      // el ajeno da 404); el caso apagado tiene su propia prueba abajo.
      await setAgentsCanCollect(true);
      const before = await bothSnapshots(world);
      const checked = { denied: 0, allowed: 0 };
      for (const route of routes) {
        const key = routeKey(route);
        const token = { ...bearer(world.panelToken("a", role)), ...idempotencyHeader(key) };
        const allowedByDesign = (DESIGN_ROLES[key] ?? []).includes(role);
        const hasParam = route.path.includes(":");
        // Una sonda que no modifica nada: con `:id`, el recurso del OTRO tenant (404); sin `:id`, una consulta o un cuerpo invalido.
        const url = hasParam ? urlFor(route, "b") : urlFor(route, "a");
        const body =
          route.method === "get" || route.method === "delete" ? undefined : probeBody(key, route);
        const res =
          key === `POST ${MGMT}/documents`
            ? await send(world.app, "post", url, token).field("kind", "contract")
            : await send(world.app, route.method, url, token, body);
        if (!allowedByDesign) {
          expect(res.status, `${key} · ${role}: ${res.text}`).toBe(403);
          expect(res.body.code, `${key} · ${role}`).toBe("FORBIDDEN");
          checked.denied += 1;
        } else {
          const expected = hasParam ? 404 : route.method === "get" ? 200 : 422;
          expect(res.status, `${key} · ${role}: ${res.text}`).toBe(expected);
          checked.allowed += 1;
        }
      }
      expect(checked.denied + checked.allowed).toBe(routes.length);
      // --- GM5-06 --- Exportar el libro diario deja SU `AuditLog` (rango y filas) en el tenant que lo pide: es lo unico que puede
      // cambiar en A, y solo si el rol lo exporta (owner y admin; el agente recibe 403 y no cambia nada). B nunca cambia.
      const after = await bothSnapshots(world);
      expect(diffSnapshots(before.b, after.b), `matriz · ${role}: B cambio`).toEqual([]);
      const changedInA = diffSnapshots(before.a, after.a);
      if (role === "agent") expect(changedInA, `matriz · ${role}: A cambio`).toEqual([]);
      else {
        expect(
          changedInA,
          `matriz · ${role}: A cambio mas que el AuditLog de la exportacion`,
        ).toEqual([
          `AuditLog (${String(before.a.AuditLog?.length)} -> ${String((before.a.AuditLog?.length ?? 0) + 1)} filas)`,
        ]);
      }
      // --- fin GM5-06 ---
      await setAgentsCanCollect(false);
    });
  }

  it("sin `agentsCanCollect`, el agente recibe el MISMO 403 en las rutas de cobro con un id propio, ajeno o inexistente, y nada cambia", async () => {
    await setAgentsCanCollect(false);
    const before = await bothSnapshots(world);
    const token = bearer(world.panelToken("a", "agent"));
    const collectRoutes = routes.filter((route) => AGENT_COLLECT_ROUTES.includes(routeKey(route)));
    expect(collectRoutes.map(routeKey).sort()).toEqual([...AGENT_COLLECT_ROUTES].sort());
    for (const route of collectRoutes) {
      const key = routeKey(route);
      const body =
        route.method === "get" || route.method === "delete" ? undefined : probeBody(key, route);
      const urls = route.path.includes(":")
        ? [urlFor(route, "a"), urlFor(route, "b"), urlFor(route, "b", true)]
        : [urlFor(route, "a")];
      const bodies: unknown[] = [];
      for (const url of urls) {
        const res = await send(world.app, route.method, url, token, body);
        expect(res.status, `${key} · ${url}: ${res.text}`).toBe(403);
        expect(res.body.code, key).toBe("FORBIDDEN");
        bodies.push(res.body);
      }
      for (const other of bodies) expect(other, `${key}: 403 distinguible`).toEqual(bodies[0]);
    }
    await expectUnchanged(world, before, "agente sin agentsCanCollect");
  });

  // --- GM4-10a --- `POST /payments` necesita `Idempotency-Key` (la sonda de arriba no manda cabeceras: 422 antes del 403).
  it("sin `agentsCanCollect`, el agente recibe el MISMO 403 al registrar un cobro con un contrato y una caja propios, ajenos o inexistentes, y nada cambia", async () => {
    await setAgentsCanCollect(false);
    const before = await bothSnapshots(world);
    const token = {
      ...bearer(world.panelToken("a", "agent")),
      "Idempotency-Key": "iso-gm4-10a-agent-off",
    };
    const url = `${MGMT}/payments`;
    const body = (contractId: string, cashAccountId: string) => ({
      contractId,
      cashAccountId,
      amount: 1000,
      receivedOn: "2026-11-11",
      method: "cash",
    });
    const bodies: unknown[] = [];
    for (const payload of [
      body(seed.a.contractId, seed.a.cashAccountId),
      body(seed.b.contractId, seed.b.cashAccountId),
      body(randomUUID(), randomUUID()),
    ]) {
      const res = await send(world.app, "post", url, token, payload);
      expect(res.status, `POST ${url}: ${res.text}`).toBe(403);
      expect(res.body.code, "POST /payments").toBe("FORBIDDEN");
      bodies.push(res.body);
    }
    for (const other of bodies)
      expect(other, "POST /payments: 403 distinguible").toEqual(bodies[0]);
    await expectUnchanged(world, before, "agente sin agentsCanCollect (POST /payments)");
  });
  // --- fin GM4-10a ---

  it("un agente no activa, rescinde ni borra un contrato, ni toca un contrato ACTIVO, ni mueve dinero: 403 y nada cambia", async () => {
    const before = await bothSnapshots(world);
    const token = bearer(world.panelToken("a", "agent"));
    const active = seed.a.contractId;
    const attempts: [string, string, string, unknown][] = [
      ["activar", "post", `${MGMT}/contracts/${draft.a.contractId}/activate`, {}],
      [
        "rescindir",
        "post",
        `${MGMT}/contracts/${active}/terminate`,
        { terminatedOn: "2027-06-01", reason: "other" },
      ],
      ["borrar un borrador", "delete", `${MGMT}/contracts/${draft.a.contractId}`, undefined],
      [
        "editar un contrato activo",
        "put",
        `${MGMT}/contracts/${active}`,
        { notifyLesseeOfAdjustments: false },
      ],
      [
        "propietarios de un contrato activo",
        "put",
        `${MGMT}/contracts/${active}/owners`,
        { owners: [{ personId: seed.a.ownerPersonId, shareBp: 10000 }] },
      ],
      [
        "garantes de un contrato activo",
        "put",
        `${MGMT}/contracts/${active}/guarantors`,
        { guarantors: [] },
      ],
      [
        "cargos de un contrato activo",
        "put",
        `${MGMT}/contracts/${active}/line-templates`,
        { lineTemplates: [] },
      ],
      [
        "recibir el deposito",
        "post",
        `${MGMT}/contracts/${active}/deposit/receive`,
        { cashAccountId: seed.a.cashAccountId, receivedOn: "2027-01-01" },
      ],
      [
        "devolver el deposito",
        "post",
        `${MGMT}/contracts/${active}/deposit/return`,
        {
          cashAccountId: seed.a.cashAccountId,
          returnedOn: "2027-01-01",
          toLesseeAmount: 1,
          toOwnersAmount: 0,
        },
      ],
      [
        "archivar una persona",
        "post",
        `${MGMT}/people/${seed.a.guarantorPersonId}/archive`,
        undefined,
      ],
      [
        "reemplazar titulares",
        "put",
        `${MGMT}/properties/${seed.a.propertyId}/owners`,
        { owners: [{ personId: seed.a.ownerPersonId, shareBp: 10000 }] },
      ],
    ];
    for (const [name, method, url, body] of attempts) {
      const res = await send(world.app, method, url, token, body);
      // Los propietarios de un contrato activo son inmutables para TODOS los roles: la regla es de estado, no de rol, asi que el
      // agente recibe lo mismo que owner y admin, 409 `INVALID_TRANSITION`. El resto es de rol: 403.
      const expected = name === "propietarios de un contrato activo" ? 409 : 403;
      expect(res.status, `${name}: ${String(res.status)} ${res.text}`).toBe(expected);
    }
    await expectUnchanged(world, before, "agente sin permiso");
  });
});

/** Cuerpo invalido (nada se crea ni se cambia) para la sonda de una ruta con cuerpo; solo importa que pase del rol al validador. */
function probeBody(key: string, route: RouteMeta): unknown {
  if (route.path.includes(":"))
    return ROUTE_BODIES[key.replace(`${MGMT}`, "").replace("/api/v1", "")] ?? {};
  if (key.includes("/settings")) return { receiptPointOfSale: -1 };
  return {};
}

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-38 · el agente no ve el CBU ni el alias; owner y admin lo ven enmascarado en la lista y completo en el detalle", () => {
  const CBU = validCbu("5550001112223");
  const ALIAS = "alias.sec38.prueba";
  let personId = "";

  beforeAll(async () => {
    const created = await send(
      world.app,
      "post",
      `${MGMT}/people`,
      bearer(world.panelToken("a", "owner")),
      {
        kind: "natural",
        name: "Titular Sec38 Financiero",
        roles: ["owner"],
        cbu: CBU,
        cbuAlias: ALIAS,
      },
    );
    expect(created.status, created.text).toBe(201);
    personId = created.body.data.id as string;
  });

  const find = (items: { id: string }[]) => items.find((p) => p.id === personId);

  it("lista: owner y admin reciben `cbuMasked` (••••NNNN, nunca el CBU entero); el agente, ni la clave", async () => {
    for (const role of ["owner", "admin"] as const) {
      const res = await send(
        world.app,
        "get",
        `${MGMT}/people`,
        bearer(world.panelToken("a", role)),
      );
      expect(res.status).toBe(200);
      const row = find(res.body.data.items) as { cbuMasked?: string } | undefined;
      expect(row?.cbuMasked, role).toBe(`••••${CBU.slice(-4)}`);
      expect(res.text, `${role}: el CBU entero en la lista`).not.toContain(CBU);
      expect(res.text, `${role}: el alias en la lista`).not.toContain(ALIAS);
    }
    const agent = await send(
      world.app,
      "get",
      `${MGMT}/people`,
      bearer(world.panelToken("a", "agent")),
    );
    expect(agent.status).toBe(200);
    const row = find(agent.body.data.items);
    expect(row, "el agente SI ve a la persona").toBeDefined();
    expect(Object.keys(row as object)).not.toContain("cbuMasked");
    expect(agent.text).not.toContain(CBU);
    expect(agent.text).not.toContain(`••••${CBU.slice(-4)}`);
    expect(agent.text).not.toContain(ALIAS);
  });

  it("detalle: owner y admin reciben el CBU y el alias completos; el agente, ni las claves", async () => {
    for (const role of ["owner", "admin"] as const) {
      const res = await send(
        world.app,
        "get",
        `${MGMT}/people/${personId}`,
        bearer(world.panelToken("a", role)),
      );
      expect(res.status).toBe(200);
      expect(res.body.data.cbu, role).toBe(CBU);
      expect(res.body.data.cbuAlias, role).toBe(ALIAS);
    }
    const agent = await send(
      world.app,
      "get",
      `${MGMT}/people/${personId}`,
      bearer(world.panelToken("a", "agent")),
    );
    expect(agent.status).toBe(200);
    expect(Object.keys(agent.body.data)).not.toContain("cbu");
    expect(Object.keys(agent.body.data)).not.toContain("cbuAlias");
    expect(agent.text).not.toContain(CBU);
    expect(agent.text).not.toContain(ALIAS);
  });

  it("el agente no recibe el CBU de nadie por NINGUNA ruta de lectura que le toca (personas, titulares, inmuebles, contratos)", async () => {
    const token = bearer(world.panelToken("a", "agent"));
    const secrets = [CBU, ALIAS, seed.a.ownerPersonCbu, seed.b.ownerPersonCbu];
    const gets = routesFor("get", token);
    expect(gets.length).toBeGreaterThanOrEqual(5);
    for (const url of gets) {
      const res = await send(world.app, "get", url, token);
      expect(res.status, url).toBe(200);
      for (const secret of secrets)
        expect(res.text, `${url} filtra ${secret}`).not.toContain(secret);
      expect(res.text, url).not.toMatch(/"cbu(Alias|Masked)?"/);
    }
    // Control: owner sobre la misma persona SI ve el CBU sembrado (la prueba no pasa por estar vacia).
    const owner = await send(
      world.app,
      "get",
      `${MGMT}/people/${seed.a.ownerPersonId}`,
      bearer(world.panelToken("a", "owner")),
    );
    expect(owner.body.data.cbu).toBe(seed.a.ownerPersonCbu);

    function routesFor(_method: string, _token: unknown): string[] {
      return [
        `${MGMT}/people`,
        `${MGMT}/people/${seed.a.ownerPersonId}`,
        `${MGMT}/people?q=${encodeURIComponent(seed.a.ownerPersonName)}`,
        `${MGMT}/properties/managed`,
        `${MGMT}/properties/${seed.a.propertyId}/owners`,
        `${MGMT}/contracts`,
        `${MGMT}/contracts/${seed.a.contractId}`,
      ];
    }
  });

  it("el agente no carga ni cambia ni borra el CBU o el alias: 403 en alta y edicion, y la persona no cambia", async () => {
    const token = bearer(world.panelToken("a", "agent"));
    const before = await bothSnapshots(world);
    const created = await send(world.app, "post", `${MGMT}/people`, token, {
      kind: "natural",
      name: "Alta Del Agente Con Cbu",
      roles: ["lessee"],
      cbu: validCbu("7770001112223"),
    });
    expect(created.status, created.text).toBe(403);
    const alias = await send(world.app, "post", `${MGMT}/people`, token, {
      kind: "natural",
      name: "Alta Del Agente Con Alias",
      roles: ["lessee"],
      cbuAlias: "alias.del.agente",
    });
    expect(alias.status, alias.text).toBe(403);
    for (const body of [{ cbu: validCbu("7770001112223") }, { cbuAlias: "alias.del.agente" }]) {
      const res = await send(world.app, "put", `${MGMT}/people/${personId}`, token, body);
      expect(res.status, `${JSON.stringify(body)}: ${res.text}`).toBe(403);
    }
    const wipe = await send(world.app, "put", `${MGMT}/people/${personId}`, token, {
      cbu: null,
      cbuAlias: null,
    });
    expect(wipe.status, `borrar el CBU: ${wipe.text}`).toBe(403);
    await expectUnchanged(world, before, "agente y CBU");
    const still = await send(
      world.app,
      "get",
      `${MGMT}/people/${personId}`,
      bearer(world.panelToken("a", "owner")),
    );
    expect(still.body.data.cbu).toBe(CBU);
    // Control: el agente SI carga una persona sin datos financieros.
    const ok = await send(world.app, "post", `${MGMT}/people`, token, {
      kind: "natural",
      name: "Alta Del Agente Sin Cbu",
      roles: ["lessee"],
    });
    expect(ok.status, ok.text).toBe(201);
    expect(Object.keys(ok.body.data)).not.toContain("cbu");
  });

  it("SEC-38 · O-25 · el agente no enumera documentos: no cambia el documento (403) y el 409 de un alta no revela a la persona existente", async () => {
    const owner = bearer(world.panelToken("a", "owner"));
    const agent = bearer(world.panelToken("a", "agent"));
    const created = await send(world.app, "post", `${MGMT}/people`, owner, {
      kind: "natural",
      name: "Titular Sec38 Documento",
      roles: ["owner"],
      documentType: "dni",
      documentNumber: "31222333",
    });
    expect(created.status, created.text).toBe(201);
    const existingId = created.body.data.id as string;
    const before = await bothSnapshots(world);
    const probe = await send(world.app, "post", `${MGMT}/people`, agent, {
      kind: "natural",
      name: "Sondeo Del Agente",
      roles: ["lessee"],
      documentType: "dni",
      documentNumber: "31222333",
    });
    expect(probe.status, probe.text).toBe(409);
    expect(probe.body.code).toBe("PERSON_DUPLICATE");
    expect(Object.keys(probe.body)).not.toContain("existingId");
    expect(probe.text).not.toContain(existingId);
    const change = await send(world.app, "put", `${MGMT}/people/${seed.a.ownerPersonId}`, agent, {
      documentType: "dni",
      documentNumber: "31222333",
    });
    expect(change.status, change.text).toBe(403);
    expect(change.text).not.toContain(existingId);
    await expectUnchanged(world, before, "agente y documento");
    // Control: owner recibe el existingId en el mismo sondeo.
    const manager = await send(world.app, "post", `${MGMT}/people`, owner, {
      kind: "natural",
      name: "Sondeo Del Titular",
      roles: ["lessee"],
      documentType: "dni",
      documentNumber: "31222333",
    });
    expect(manager.status).toBe(409);
    expect(manager.body.existingId).toBe(existingId);
  });

  it("el agente no ve el CBU por SQL del servicio: el contexto del tenant lo ve (es dato del tenant), el de superadmin y system no", async () => {
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(await countRows(c, "Person", `"cbu" = '${CBU}'`)).toBe(1);
    });
    for (const role of ["superadmin", "system"] as const) {
      await inContext(appClient, { role }, async (c) => {
        expect(await countRows(c, "Person", `"cbu" IS NOT NULL`)).toBe(0);
      });
    }
  });
});
