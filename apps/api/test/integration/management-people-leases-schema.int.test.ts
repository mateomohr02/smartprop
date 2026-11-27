import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import {
  ContractLineTemplateModel,
  DocumentModel,
  LeaseContractGuarantorModel,
  LeaseContractModel,
  LeaseContractOwnerModel,
  PersonModel,
  PropertyOwnerModel,
  initModels,
} from "../../src/db/models/index.js";
import { MODEL_REGISTRY, type ModelRegistration } from "../../src/db/tenant-models.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { inContext } from "../../test-utils/db-context.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

const NAME = "064-management-people-contracts";
const TABLES = [
  "ContractLineTemplate",
  "Document",
  "LeaseContract",
  "LeaseContractGuarantor",
  "LeaseContractOwner",
  "Person",
  "PropertyOwner",
] as const;
const FUNCTIONS = [
  "document_guard",
  "lease_contract_child_guard",
  "lease_contract_guard",
  "lease_contract_owner_share_check",
  "lease_contract_owners_complete_check",
  "management_person_role_check",
  "property_owner_share_check",
];
const REGISTRY = MODEL_REGISTRY as Record<string, ModelRegistration>;

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Migracion 064 (D47, D48, GM2-02): personas, titulares del inmueble, contratos de locacion, sus hijos y documentos privados, contra
 * un Postgres real con RLS. Cubre SEC-20 (esquema, RLS, privilegios y guard de las tablas nuevas), SEC-21 (FK compuestas: nadie
 * apunta a una persona, un contrato o un inmueble de otro tenant, tampoco desde `LedgerAccount`), INV-08 (suma de porcentajes),
 * el EXCLUDE de solapamiento y los disparadores de estado. El modulo `people`, `leases` y `documents` (GM2-04..06) y la suite de
 * aislamiento del hito (GM2-09) lo repiten sobre los servicios y los endpoints.
 */
describe("migracion 064 · personas, contratos y documentos de la gestion (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let appSequelize: Sequelize;
  let counter = 0;

  interface World {
    tenantId: string;
    userId: string;
    propertyId: string;
    otherPropertyId: string;
    /** Inmueble con un titular de 10000 sembrado de base (los tests de titulares no lo tocan). */
    ownedPropertyId: string;
    ownerId: string;
    owner2Id: string;
    lesseeId: string;
    guarantorId: string;
    contactId: string;
  }
  let a: World;
  let b: World;

  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await migrator.query<{ v: T }>(sql, params)).rows[0]!.v;

  /** Transaccion real de `app` con el contexto de un tenant (`SET LOCAL`): `fn` y COMMIT; un fallo hace ROLLBACK y se relanza. */
  async function commitAs<T>(tenantId: string, fn: (client: Client) => Promise<T>): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', '', true)`,
        [tenantId],
      );
      const result = await fn(app);
      await app.query("COMMIT");
      return result;
    } catch (error) {
      await app.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  /** Transaccion del `migrator` (dueño con BYPASSRLS): siembra y verificaciones. */
  async function commitMigrator<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    await migrator.query("BEGIN");
    try {
      const result = await fn(migrator);
      await migrator.query("COMMIT");
      return result;
    } catch (error) {
      await migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async function failure(operation: Promise<unknown>): Promise<PgError | null> {
    try {
      await operation;
      return null;
    } catch (error) {
      return error as PgError;
    }
  }

  async function expectFails(
    operation: Promise<unknown>,
    code: string,
    constraint?: string,
  ): Promise<void> {
    const error = await failure(operation);
    expect(error, `se esperaba el error ${code} ${constraint ?? ""}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  /** INSERT generico: `values` es columna -> valor. */
  async function insertRow(
    client: Client,
    table: string,
    values: Record<string, unknown>,
  ): Promise<string> {
    const columns = Object.keys(values);
    const placeholders = columns.map((_, index) => `$${String(index + 1)}`);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(",")})
       VALUES (${placeholders.join(",")}) RETURNING "id"`,
      columns.map((column) => values[column]),
    );
    return rows[0]!.id;
  }

  const person = (
    w: World,
    roles: string[],
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => {
    counter += 1;
    return {
      tenantId: w.tenantId,
      kind: "natural",
      name: `Persona ${String(counter)}`,
      roles,
      ...extra,
    };
  };

  const contractValues = (
    w: World,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => {
    counter += 1;
    return {
      tenantId: w.tenantId,
      number: counter,
      propertyId: w.propertyId,
      lesseeId: w.lesseeId,
      regime: "law27551",
      startDate: "2026-01-01",
      endDate: "2027-01-01",
      currency: "ARS",
      baseRentAmount: 250_000,
      currentRentAmount: 250_000,
      indexType: "icl",
      adjustEveryMonths: 12,
      dueDay: 10,
      lateFeeDailyBp: 10,
      lateFeeDestination: "owner",
      adminFeeBp: 500,
      adminFeeBase: "rent",
      ...extra,
    };
  };

  const ACTIVATION = {
    firstInstallmentPeriod: "2026-01-01",
    adjustmentAnchor: "2026-01-01",
  };

  /** Flujo real del servicio con `app`: borrador, propietario al firmar y activacion, en una transaccion. */
  async function activeContract(
    w: World,
    extra: Record<string, unknown> = {},
    ownerPersonIds: string[] = [w.ownerId],
  ): Promise<string> {
    return commitAs(w.tenantId, async (c) => {
      const values = contractValues(w, extra);
      const contractId = await insertRow(c, "LeaseContract", values);
      const share = Math.floor(10000 / ownerPersonIds.length);
      let rest = 10000;
      for (const [index, personId] of ownerPersonIds.entries()) {
        const bp = index === ownerPersonIds.length - 1 ? rest : share;
        rest -= bp;
        await insertRow(c, "LeaseContractOwner", {
          tenantId: w.tenantId,
          contractId,
          personId,
          shareBp: bp,
        });
      }
      await c.query(
        `UPDATE "LeaseContract" SET "status" = 'active', "activatedAt" = now(), "activatedBy" = $2,
           "firstInstallmentPeriod" = $3, "adjustmentAnchor" = $4 WHERE "id" = $1 AND "tenantId" = $5`,
        [
          contractId,
          w.userId,
          `${String(values.startDate).slice(0, 7)}-01`,
          String(values.startDate),
          w.tenantId,
        ],
      );
      return contractId;
    });
  }

  const draftContract = (w: World, extra: Record<string, unknown> = {}): Promise<string> =>
    commitAs(w.tenantId, (c) => insertRow(c, "LeaseContract", contractValues(w, extra)));

  async function seedWorld(slug: string): Promise<World> {
    const tenantId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [slug],
      )
    ).rows[0]!.id;
    const typeId = await scalar<string>(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ($1,'Casa') RETURNING "id" AS v`,
      [`casa-${randomUUID().slice(0, 8)}`],
    );
    const w = { tenantId } as World;
    w.userId = await insertRow(migrator, "User", {
      tenantId,
      role: "owner",
      email: `${slug}@example.com`,
      emailNorm: `${slug}@example.com`,
      name: `Usuario ${slug}`,
      passwordHash: "hash-de-prueba",
    });
    w.propertyId = await insertRow(migrator, "Property", {
      tenantId,
      propertyTypeId: typeId,
      address: "Calle falsa 123",
    });
    w.otherPropertyId = await insertRow(migrator, "Property", {
      tenantId,
      propertyTypeId: typeId,
      address: "Calle falsa 456",
    });
    w.ownedPropertyId = await insertRow(migrator, "Property", {
      tenantId,
      propertyTypeId: typeId,
      address: "Calle falsa 789",
    });
    w.ownerId = await insertRow(migrator, "Person", person(w, ["owner"]));
    w.owner2Id = await insertRow(migrator, "Person", person(w, ["owner"]));
    w.lesseeId = await insertRow(migrator, "Person", person(w, ["lessee"]));
    w.guarantorId = await insertRow(migrator, "Person", person(w, ["guarantor"]));
    w.contactId = await insertRow(migrator, "Contact", {
      tenantId,
      name: "Contacto de prueba",
      emailNorm: `contacto-${slug}@example.com`,
    });
    return w;
  }

  /**
   * Una fila en cada tabla nueva para el tenant: titular de un inmueble, contrato activo con su propietario al firmar, un garante, un
   * cargo programado y un documento. Pasa por `app` y por los disparadores, como lo hara el servicio.
   */
  async function seedBaseline(w: World): Promise<void> {
    await commitAs(w.tenantId, (c) =>
      insertRow(c, "PropertyOwner", {
        tenantId: w.tenantId,
        propertyId: w.ownedPropertyId,
        personId: w.ownerId,
        shareBp: 10000,
      }),
    );
    const contractId = await activeContract(w);
    const documentId = randomUUID();
    await commitAs(w.tenantId, async (c) => {
      await insertRow(c, "LeaseContractGuarantor", {
        tenantId: w.tenantId,
        contractId,
        personId: w.guarantorId,
      });
      await insertRow(c, "ContractLineTemplate", {
        tenantId: w.tenantId,
        contractId,
        kind: "expenses",
        description: "Expensas",
        fromPeriod: "2026-01-01",
      });
      await insertRow(c, "Document", {
        id: documentId,
        tenantId: w.tenantId,
        kind: "contract",
        ownerType: "lease_contract",
        ownerId: contractId,
        fileName: "contrato.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        storageKey: `tenants/${w.tenantId}/documents/${documentId}`,
        sha256: "c".repeat(64),
        status: "available",
        uploadedBy: w.userId,
      });
    });
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    appSequelize = connectSequelize(pg.appUri);
    initModels(appSequelize);
    a = await seedWorld("m064a");
    b = await seedWorld("m064b");
    await seedBaseline(a);
    await seedBaseline(b);
  }, 240_000);

  afterAll(async () => {
    await appSequelize?.close();
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  describe("esquema, RLS y privilegios (SEC-20)", () => {
    it("crea las siete tablas con RLS ENABLE + FORCE y tenantId NOT NULL", async () => {
      const { rows } = await migrator.query<{ relname: string; rls: boolean; force: boolean }>(
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class
          WHERE relname = ANY($1) AND relkind = 'r' ORDER BY relname`,
        [[...TABLES]],
      );
      expect(rows.map((r) => [r.relname, r.rls, r.force])).toEqual(
        TABLES.map((table) => [table, true, true]),
      );
      for (const table of TABLES) {
        expect(
          await scalar<string>(
            `SELECT is_nullable AS v FROM information_schema.columns
              WHERE table_name = $1 AND column_name = 'tenantId'`,
            [table],
          ),
          table,
        ).toBe("NO");
      }
    });

    it("una sola politica tenant_isolation por tabla, y ninguna nombra a superadmin ni a system (D47.5)", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{
          policyname: string;
          cmd: string;
          qual: string;
          with_check: string;
        }>(
          `SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`,
          [table],
        );
        expect(
          rows.map((r) => [r.policyname, r.cmd]),
          table,
        ).toEqual([["tenant_isolation", "ALL"]]);
        for (const expr of [rows[0]!.qual, rows[0]!.with_check]) {
          expect(expr).toContain("NULLIF");
          expect(expr).toContain("app.role");
          expect(expr).not.toMatch(/superadmin|system/);
        }
      }
    });

    it("privilegios de app exactos y coherentes con MODEL_REGISTRY: Person y Document sin DELETE; el resto con los cuatro", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY 1`,
          [table],
        );
        const expected = [
          ...(REGISTRY[table]!.appPrivileges ?? ["SELECT", "INSERT", "UPDATE", "DELETE"]),
        ].sort();
        expect(
          rows.map((r) => r.privilege_type),
          table,
        ).toEqual(expected);
        expect(REGISTRY[table]!.scope).toBe("tenant-column");
        expect(REGISTRY[table]!.superadminRead).toBeUndefined();
      }
      expect(REGISTRY.Person!.appPrivileges).toEqual(["SELECT", "INSERT", "UPDATE"]);
      expect(REGISTRY.Document!.appPrivileges).toEqual(["SELECT", "INSERT", "UPDATE"]);
    });

    it("sin funciones SECURITY DEFINER nuevas: las de la 064 son SECURITY INVOKER con search_path fijo", async () => {
      const { rows } = await migrator.query<{
        proname: string;
        prosecdef: boolean;
        config: string[] | null;
      }>(
        `SELECT proname, prosecdef, proconfig AS config FROM pg_proc WHERE proname = ANY($1) ORDER BY 1`,
        [FUNCTIONS],
      );
      expect(rows.map((r) => r.proname)).toEqual([...FUNCTIONS].sort());
      for (const row of rows) {
        expect(row.prosecdef, row.proname).toBe(false);
        expect(row.config?.join(","), row.proname).toContain("search_path=pg_catalog, pg_temp");
      }
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );
    });

    it("todos los disparadores de las tablas nuevas estan en ENABLE ALWAYS", async () => {
      const { rows } = await migrator.query<{ tgname: string; tgenabled: string }>(
        `SELECT t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE c.relname = ANY($1) AND NOT t.tgisinternal ORDER BY 1`,
        [[...TABLES]],
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        "ContractLineTemplate_guard",
        "Document_guard",
        "LeaseContractGuarantor_guard",
        "LeaseContractGuarantor_person_role",
        "LeaseContractOwner_guard",
        "LeaseContractOwner_person_role",
        "LeaseContractOwner_share_sum",
        "LeaseContract_guard",
        "LeaseContract_lessee_role",
        "LeaseContract_owners_complete",
        "PropertyOwner_person_role",
        "PropertyOwner_share_sum",
      ]);
      for (const row of rows) expect(row.tgenabled, row.tgname).toBe("A");
    });

    it("app no puede apagar un disparador (no es dueño de la tabla)", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`ALTER TABLE "LeaseContract" DISABLE TRIGGER "LeaseContract_guard"`),
        ),
        "42501",
      );
    });

    it("cada tabla tiene un indice que empieza por tenantId; unicos por documento, numero y persona", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{ first: string }>(
          `SELECT (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[0]) AS first
             FROM pg_index i WHERE i.indrelid = $1::regclass`,
          [`"${table}"`],
        );
        expect(
          rows.some((r) => r.first === "tenantId"),
          table,
        ).toBe(true);
      }
      const { rows } = await migrator.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = ANY($1) AND indexdef LIKE 'CREATE UNIQUE%'`,
        [[...TABLES]],
      );
      expect(rows.map((r) => r.indexname)).toEqual(
        expect.arrayContaining([
          "Person_tenant_document_key",
          "PropertyOwner_tenant_property_person_key",
          "LeaseContract_tenant_number_key",
          "LeaseContractOwner_tenant_contract_person_key",
          "LeaseContractGuarantor_tenant_contract_person_key",
        ]),
      );
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname = 'LeaseContract_no_overlap' AND contype = 'x'`,
        ),
      ).toBe(1);
    });
  });

  describe("RLS basica", () => {
    it("sin app.tenant_id las siete tablas devuelven 0 filas (falla cerrado)", async () => {
      for (const table of TABLES) {
        const rows = await inContext(
          app,
          null,
          async (c) => (await c.query(`SELECT 1 FROM "${table}"`)).rowCount,
        );
        expect(rows, table).toBe(0);
      }
    });

    it("con el tenant A solo ven filas de A; con superadmin o system, ninguna (aunque lleven app.tenant_id)", async () => {
      for (const table of TABLES) {
        const own = await inContext(
          app,
          { tenantId: a.tenantId },
          async (c) =>
            (await c.query<{ tenantId: string }>(`SELECT "tenantId" FROM "${table}"`)).rows,
        );
        expect(own.length, table).toBeGreaterThan(0);
        expect(
          own.every((row) => row.tenantId === a.tenantId),
          table,
        ).toBe(true);
        for (const role of ["superadmin", "system"] as const) {
          const rows = await inContext(
            app,
            { role, tenantId: a.tenantId },
            async (c) => (await c.query(`SELECT 1 FROM "${table}"`)).rowCount,
          );
          expect(rows, `${table} como ${role}`).toBe(0);
        }
      }
    });

    it("no se inserta una fila de otro tenant (42501) ni se lee la del vecino por id", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "Person", person(b, ["owner"]))),
        "42501",
      );
      const seen = await inContext(
        app,
        { tenantId: a.tenantId },
        async (c) =>
          (await c.query(`SELECT 1 FROM "Person" WHERE "id" = $1`, [b.ownerId])).rowCount,
      );
      expect(seen).toBe(0);
    });
  });

  describe("Person", () => {
    const insert = (values: Record<string, unknown>) =>
      commitAs(a.tenantId, (c) => insertRow(c, "Person", values));

    it("acepta una persona valida con documento, CBU, alias y contacto de origen", async () => {
      const id = await insert(
        person(a, ["owner", "lessee"], {
          documentType: "cuit",
          documentNumber: "20111111112",
          emailNorm: "persona@example.com",
          phoneE164: "+5493515550100",
          address: "Calle 1",
          cbu: "0".repeat(22),
          cbuAlias: "mi.alias.cbu",
          contactId: a.contactId,
        }),
      );
      expect(id).toBeTruthy();
    });

    it.each<[string, Record<string, unknown>, string]>([
      ["kind", { kind: "robot" }, "Person_kind_check"],
      ["nombre vacio", { name: "   " }, "Person_name_check"],
      ["nombre largo", { name: "x".repeat(161) }, "Person_name_check"],
      [
        "tipo de documento inexistente",
        { documentType: "libreta", documentNumber: "1" },
        "Person_documentNumber_format_check",
      ],
      ["documento sin tipo", { documentNumber: "123" }, "Person_document_pair_check"],
      ["tipo sin documento", { documentType: "dni" }, "Person_document_pair_check"],
      [
        "DNI con letras",
        { documentType: "dni", documentNumber: "12A456" },
        "Person_documentNumber_format_check",
      ],
      [
        "CUIT de 10 digitos",
        { documentType: "cuit", documentNumber: "2011111111" },
        "Person_documentNumber_format_check",
      ],
      [
        "pasaporte en minusculas",
        { documentType: "passport", documentNumber: "ab123" },
        "Person_documentNumber_format_check",
      ],
      [
        "pasaporte con espacio",
        { documentType: "passport", documentNumber: "AB 123" },
        "Person_documentNumber_format_check",
      ],
      ["email en mayusculas", { emailNorm: "Persona@Example.com" }, "Person_emailNorm_check"],
      ["telefono no E.164", { phoneE164: "351-555" }, "Person_phoneE164_check"],
      ["domicilio largo", { address: "x".repeat(201) }, "Person_address_check"],
      ["CBU de 21 digitos", { cbu: "1".repeat(21) }, "Person_cbu_check"],
      ["CBU con letras", { cbu: `${"1".repeat(21)}a` }, "Person_cbu_check"],
      ["alias corto", { cbuAlias: "abc" }, "Person_cbuAlias_check"],
      ["sin roles", { roles: [] }, "Person_roles_check"],
      ["rol inexistente", { roles: ["owner", "broker"] }, "Person_roles_check"],
      [
        "anonimizada con documento",
        {
          anonymizedAt: new Date(),
          name: "Persona anonimizada",
          documentType: "dni",
          documentNumber: "1",
        },
        "Person_anonymized_check",
      ],
      [
        "anonimizada con otro nombre",
        { anonymizedAt: new Date(), name: "Juan Perez" },
        "Person_anonymized_check",
      ],
    ])("rechaza %s", async (_label, extra, constraint) => {
      await expectFails(insert(person(a, ["owner"], extra)), "23514", constraint);
    });

    it("una persona anonimizada valida: nombre fijo y sin datos personales", async () => {
      await insert(person(a, ["owner"], { anonymizedAt: new Date(), name: "Persona anonimizada" }));
    });

    it("el documento es unico por tenant (23505) pero puede repetirse en otro tenant; sin documento no choca", async () => {
      const doc = { documentType: "dni", documentNumber: "99887766" };
      await insert(person(a, ["owner"], doc));
      await expectFails(insert(person(a, ["lessee"], doc)), "23505", "Person_tenant_document_key");
      await commitAs(b.tenantId, (c) => insertRow(c, "Person", person(b, ["owner"], doc)));
      await insert(person(a, ["owner"]));
      await insert(person(a, ["owner"]));
    });

    it("SEC-21: contactId de otro tenant falla con 23503 (FK compuesta)", async () => {
      await expectFails(
        insert(person(a, ["owner"], { contactId: b.contactId })),
        "23503",
        "Person_contact_fkey",
      );
    });

    it("app no borra personas (sin DELETE: 42501); si las actualiza", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) => c.query(`DELETE FROM "Person" WHERE "id" = $1`, [a.ownerId])),
        "42501",
      );
      await commitAs(a.tenantId, (c) =>
        c.query(`UPDATE "Person" SET "archivedAt" = now() WHERE "id" = $1`, [a.owner2Id]),
      );
      await commitAs(a.tenantId, (c) =>
        c.query(`UPDATE "Person" SET "archivedAt" = NULL WHERE "id" = $1`, [a.owner2Id]),
      );
    });
  });

  describe("PropertyOwner y la suma de porcentajes (INV-08)", () => {
    const owner = (w: World, personId: string, shareBp: number, propertyId = w.propertyId) => ({
      tenantId: w.tenantId,
      propertyId,
      personId,
      shareBp,
    });

    it("un inmueble sin titulares es valido; un solo titular de 10000 y dos de 6000 + 4000 tambien", async () => {
      const property = a.otherPropertyId;
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "PropertyOwner", owner(a, a.ownerId, 6000, property));
        await insertRow(c, "PropertyOwner", owner(a, a.owner2Id, 4000, property));
      });
      expect(
        await scalar<number>(
          `SELECT sum("shareBp")::int AS v FROM "PropertyOwner" WHERE "propertyId" = $1`,
          [property],
        ),
      ).toBe(10000);
    });

    it("una suma distinta de 10000 falla al CONFIRMAR (23514 PropertyOwner_share_sum_check) y no deja nada", async () => {
      const property = b.otherPropertyId;
      await expectFails(
        commitAs(b.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(b, b.ownerId, 9999, property)),
        ),
        "23514",
        "PropertyOwner_share_sum_check",
      );
      await expectFails(
        commitAs(b.tenantId, async (c) => {
          await insertRow(c, "PropertyOwner", owner(b, b.ownerId, 6000, property));
          await insertRow(c, "PropertyOwner", owner(b, b.owner2Id, 5000, property));
        }),
        "23514",
        "PropertyOwner_share_sum_check",
      );
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "PropertyOwner" WHERE "propertyId" = $1`,
          [property],
        ),
      ).toBe(0);
    });

    it("el conjunto se reemplaza completo en UNA transaccion (borrar e insertar) sin pasar por 10000 en el medio", async () => {
      const property = b.propertyId;
      await commitAs(b.tenantId, (c) =>
        insertRow(c, "PropertyOwner", owner(b, b.ownerId, 10000, property)),
      );
      await commitAs(b.tenantId, async (c) => {
        await c.query(`DELETE FROM "PropertyOwner" WHERE "propertyId" = $1 AND "tenantId" = $2`, [
          property,
          b.tenantId,
        ]);
        await insertRow(c, "PropertyOwner", owner(b, b.ownerId, 3000, property));
        await insertRow(c, "PropertyOwner", owner(b, b.owner2Id, 7000, property));
      });
      // Borrar a un titular y dejar la suma en 3000 falla; borrarlos a todos (inmueble sin titulares) es valido.
      await expectFails(
        commitAs(b.tenantId, (c) =>
          c.query(`DELETE FROM "PropertyOwner" WHERE "personId" = $1 AND "tenantId" = $2`, [
            b.owner2Id,
            b.tenantId,
          ]),
        ),
        "23514",
        "PropertyOwner_share_sum_check",
      );
      await commitAs(b.tenantId, (c) =>
        c.query(`DELETE FROM "PropertyOwner" WHERE "propertyId" = $1 AND "tenantId" = $2`, [
          property,
          b.tenantId,
        ]),
      );
    });

    it("shareBp fuera de 1..10000 y titular repetido fallan; la persona debe tener el rol owner (al confirmar)", async () => {
      const property = a.otherPropertyId;
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, a.owner2Id, 0, property)),
        ),
        "23514",
        "PropertyOwner_shareBp_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, a.owner2Id, 10001, property)),
        ),
        "23514",
        "PropertyOwner_shareBp_check",
      );
      // a.otherPropertyId ya tiene a ownerId y owner2Id (6000 + 4000): repetir al titular choca con el unico.
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, a.ownerId, 100, property)),
        ),
        "23505",
        "PropertyOwner_tenant_property_person_key",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, a.lesseeId, 10000, a.propertyId)),
        ),
        "23514",
        "PropertyOwner_person_role_check",
      );
    });

    it("el rol se agrega y el titular se carga en la misma transaccion, en cualquier orden", async () => {
      const personId = await commitAs(a.tenantId, (c) =>
        insertRow(c, "Person", person(a, ["lessee"])),
      );
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "PropertyOwner", owner(a, personId, 10000, a.propertyId));
        await c.query(
          `UPDATE "Person" SET "roles" = ARRAY['lessee','owner'] WHERE "id" = $1 AND "tenantId" = $2`,
          [personId, a.tenantId],
        );
      });
    });

    it("SEC-21: una persona o un inmueble de otro tenant fallan con 23503 aunque se conozca el UUID", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, b.ownerId, 10000, a.propertyId)),
        ),
        "23503",
        "PropertyOwner_person_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "PropertyOwner", owner(a, a.ownerId, 10000, b.propertyId)),
        ),
        "23503",
        "PropertyOwner_property_fkey",
      );
    });
  });

  describe("LeaseContract", () => {
    it("el flujo del servicio: borrador, propietario al firmar y activacion en una transaccion", async () => {
      const id = await activeContract(a, { startDate: "2040-01-01", endDate: "2041-01-01" });
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "LeaseContract" WHERE "id" = $1`, [id]),
      ).toBe("active");
    });

    it.each<[string, Record<string, unknown>, string, "app" | "migrator"]>([
      [
        "status",
        { status: "paused", ...ACTIVATION, activatedAt: new Date() },
        "LeaseContract_status_check",
        "migrator",
      ],
      ["regimen", { regime: "ley_inventada" }, "LeaseContract_regime_check", "app"],
      ["moneda", { currency: "EUR" }, "LeaseContract_currency_check", "app"],
      ["fin igual al inicio", { endDate: "2026-01-01" }, "LeaseContract_dates_check", "app"],
      ["fin anterior al inicio", { endDate: "2025-12-31" }, "LeaseContract_dates_check", "app"],
      [
        "plazo de 121 meses",
        { startDate: "2026-01-01", endDate: "2036-02-01" },
        "LeaseContract_dates_check",
        "app",
      ],
      ["alquiler base 0", { baseRentAmount: 0 }, "LeaseContract_baseRentAmount_check", "app"],
      [
        "alquiler base enorme",
        { baseRentAmount: "9000000000000001" },
        "LeaseContract_baseRentAmount_check",
        "app",
      ],
      [
        "alquiler vigente negativo",
        { currentRentAmount: -1 },
        "LeaseContract_currentRentAmount_check",
        "app",
      ],
      [
        "vigente desde un dia 15",
        { currentRentFrom: "2026-03-15" },
        "LeaseContract_currentRentFrom_check",
        "app",
      ],
      ["indice invalido", { indexType: "uva" }, "LeaseContract_indexType_check", "app"],
      [
        "ajuste cada 13 meses",
        { adjustEveryMonths: 13 },
        "LeaseContract_adjustEveryMonths_check",
        "app",
      ],
      [
        "indice sin periodicidad",
        { adjustEveryMonths: null },
        "LeaseContract_adjustEveryMonths_check",
        "app",
      ],
      [
        "monto fijo con periodicidad",
        { indexType: "none" },
        "LeaseContract_adjustEveryMonths_check",
        "app",
      ],
      ["desfase de 4 meses", { indexLagMonths: 4 }, "LeaseContract_indexLag_check", "app"],
      ["desfase de 32 dias", { indexLagDays: 32 }, "LeaseContract_indexLag_check", "app"],
      ["vence el dia 0", { dueDay: 0 }, "LeaseContract_dueDay_check", "app"],
      ["vence el dia 29", { dueDay: 29 }, "LeaseContract_dueDay_check", "app"],
      ["punitorio de 101 bp", { lateFeeDailyBp: 101 }, "LeaseContract_lateFeeDailyBp_check", "app"],
      [
        "destino de punitorios",
        { lateFeeDestination: "nadie" },
        "LeaseContract_lateFeeDestination_check",
        "app",
      ],
      ["honorarios de 2501 bp", { adminFeeBp: 2501 }, "LeaseContract_adminFeeBp_check", "app"],
      ["base de honorarios", { adminFeeBase: "todo" }, "LeaseContract_adminFeeBase_check", "app"],
      [
        "primer periodo dia 2",
        { firstInstallmentPeriod: "2026-01-02" },
        "LeaseContract_firstInstallmentPeriod_check",
        "app",
      ],
      [
        "primer periodo anterior al inicio",
        { firstInstallmentPeriod: "2025-12-01" },
        "LeaseContract_firstInstallmentPeriod_check",
        "app",
      ],
      [
        "deposito negativo",
        { depositAmount: -1, depositStatus: "pending" },
        "LeaseContract_depositAmount_check",
        "app",
      ],
      [
        "estado de deposito",
        { depositStatus: "perdido" },
        "LeaseContract_depositStatus_check",
        "app",
      ],
      [
        "deposito pendiente sin monto",
        { depositStatus: "pending" },
        "LeaseContract_deposit_pair_check",
        "app",
      ],
      [
        "monto de deposito sin estado",
        { depositAmount: 1000 },
        "LeaseContract_deposit_pair_check",
        "app",
      ],
      [
        "motivo de rescision invalido",
        { terminationReason: "capricho" },
        "LeaseContract_terminationReason_check",
        "app",
      ],
      [
        "motivo en un borrador",
        { terminationReason: "breach" },
        "LeaseContract_termination_check",
        "app",
      ],
      [
        "rescision en un borrador",
        { terminatedOn: "2026-06-01" },
        "LeaseContract_termination_check",
        "app",
      ],
      [
        "activatedAt en un borrador",
        { activatedAt: new Date() },
        "LeaseContract_activatedAt_check",
        "app",
      ],
      [
        "contrato anterior igual a si mismo",
        { previousContractId: "self" },
        "LeaseContract_previous_self_check",
        "app",
      ],
    ])("rechaza %s", async (_label, extra, constraint, who) => {
      const run = async (client: Client): Promise<string> => {
        const values = contractValues(a, extra);
        if (extra.previousContractId === "self") {
          const id = randomUUID();
          values.id = id;
          values.previousContractId = id;
        }
        return insertRow(client, "LeaseContract", values);
      };
      const operation = who === "migrator" ? commitMigrator(run) : commitAs(a.tenantId, run);
      await expectFails(operation, "23514", constraint);
    });

    it("un contrato fuera de borrador exige primer periodo y ancla de ajuste (como datos de activacion)", async () => {
      await expectFails(
        commitMigrator((c) =>
          insertRow(
            c,
            "LeaseContract",
            contractValues(a, { status: "active", activatedAt: new Date() }),
          ),
        ),
        "23514",
        "LeaseContract_activation_data_check",
      );
    });

    it("el numero es unico por tenant (23505) y puede repetirse en otro", async () => {
      const number = 7_000_000 + counter;
      await draftContract(a, { number });
      await expectFails(draftContract(a, { number }), "23505", "LeaseContract_tenant_number_key");
      await draftContract(b, { number });
    });

    it("el inquilino debe tener el rol lessee (al confirmar) y existir en el mismo tenant (23503)", async () => {
      await expectFails(
        draftContract(a, { lesseeId: a.ownerId }),
        "23514",
        "LeaseContract_lessee_role_check",
      );
      await expectFails(
        draftContract(a, { lesseeId: b.lesseeId }),
        "23503",
        "LeaseContract_lessee_fkey",
      );
      await expectFails(
        draftContract(a, { propertyId: b.propertyId }),
        "23503",
        "LeaseContract_property_fkey",
      );
    });

    it("un contrato nace en borrador: app no inserta uno activo (el guard lo frena)", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(
            c,
            "LeaseContract",
            contractValues(a, { status: "active", ...ACTIVATION, activatedAt: new Date() }),
          ),
        ),
        "23514",
        "LeaseContract_initial_status_check",
      );
    });

    it("renovacion: previousContractId solo apunta a un contrato del MISMO inmueble y del mismo tenant (23503)", async () => {
      const original = await draftContract(a, { propertyId: a.otherPropertyId });
      await draftContract(a, { propertyId: a.otherPropertyId, previousContractId: original });
      await expectFails(
        draftContract(a, { propertyId: a.propertyId, previousContractId: original }),
        "23503",
        "LeaseContract_previous_fkey",
      );
      const foreign = await draftContract(b);
      await expectFails(
        draftContract(a, { previousContractId: foreign }),
        "23503",
        "LeaseContract_previous_fkey",
      );
    });

    describe("solapamiento (EXCLUDE gist, solo entre contratos activos del mismo inmueble)", () => {
      const span = (startDate: string, endDate: string) => ({ startDate, endDate });

      it("dos contratos activos con plazos que se pisan fallan con 23P01 (incluye el ultimo dia)", async () => {
        const w = b;
        await activeContract(w, {
          propertyId: w.otherPropertyId,
          ...span("2031-01-01", "2031-12-31"),
        });
        await expectFails(
          activeContract(w, { propertyId: w.otherPropertyId, ...span("2031-06-01", "2032-06-01") }),
          "23P01",
          "LeaseContract_no_overlap",
        );
        await expectFails(
          activeContract(w, { propertyId: w.otherPropertyId, ...span("2031-12-31", "2032-12-31") }),
          "23P01",
          "LeaseContract_no_overlap",
        );
        await expectFails(
          activeContract(w, { propertyId: w.otherPropertyId, ...span("2030-06-01", "2031-01-01") }),
          "23P01",
          "LeaseContract_no_overlap",
        );
      });

      it("contiguos, de otro inmueble o de otro tenant no se pisan", async () => {
        const w = a;
        const property = w.otherPropertyId;
        await activeContract(w, { propertyId: property, ...span("2033-01-01", "2033-12-31") });
        await activeContract(w, { propertyId: property, ...span("2034-01-01", "2034-12-31") });
        await activeContract(w, { propertyId: w.propertyId, ...span("2033-01-01", "2033-12-31") });
        await activeContract(b, {
          propertyId: b.otherPropertyId,
          ...span("2033-01-01", "2033-12-31"),
        });
      });

      it("los borradores se pisan entre si, pero la ACTIVACION de uno que pisa a un activo falla", async () => {
        const property = a.otherPropertyId;
        await activeContract(a, { propertyId: property, ...span("2036-01-01", "2036-12-31") });
        const draftOne = await draftContract(a, {
          propertyId: property,
          ...span("2036-03-01", "2037-03-01"),
        });
        await draftContract(a, { propertyId: property, ...span("2036-04-01", "2037-04-01") });
        await expectFails(
          commitAs(a.tenantId, async (c) => {
            await insertRow(c, "LeaseContractOwner", {
              tenantId: a.tenantId,
              contractId: draftOne,
              personId: a.ownerId,
              shareBp: 10000,
            });
            await c.query(
              `UPDATE "LeaseContract" SET "status" = 'active', "activatedAt" = now(),
                 "firstInstallmentPeriod" = '2036-03-01', "adjustmentAnchor" = '2036-03-01'
               WHERE "id" = $1 AND "tenantId" = $2`,
              [draftOne, a.tenantId],
            );
          }),
          "23P01",
          "LeaseContract_no_overlap",
        );
      });

      it("un contrato rescindido o finalizado deja de ocupar el inmueble", async () => {
        const property = b.otherPropertyId;
        const first = await activeContract(b, {
          propertyId: property,
          ...span("2037-01-01", "2037-12-31"),
        });
        await commitAs(b.tenantId, (c) =>
          c.query(
            `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2037-05-31',
               "terminationReason" = 'mutual_agreement' WHERE "id" = $1 AND "tenantId" = $2`,
            [first, b.tenantId],
          ),
        );
        await activeContract(b, { propertyId: property, ...span("2037-06-01", "2038-05-31") });
      });
    });

    describe("maquina de estados y guard", () => {
      it("draft -> active -> ended y draft -> active -> terminated son validas", async () => {
        const ended = await activeContract(a, {
          propertyId: a.otherPropertyId,
          startDate: "2041-01-01",
          endDate: "2041-12-31",
        });
        await commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = $1 AND "tenantId" = $2`,
            [ended, a.tenantId],
          ),
        );
        const terminated = await activeContract(a, {
          propertyId: a.otherPropertyId,
          startDate: "2042-01-01",
          endDate: "2042-12-31",
        });
        await commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2042-06-30',
               "terminationReason" = 'lessee_request' WHERE "id" = $1 AND "tenantId" = $2`,
            [terminated, a.tenantId],
          ),
        );
      });

      it.each([
        ["draft", "ended"],
        ["draft", "terminated"],
        ["active", "draft"],
        ["ended", "active"],
        ["ended", "terminated"],
        ["terminated", "active"],
        ["terminated", "ended"],
      ])("%s -> %s no esta permitido (sin vuelta atras)", async (from, to) => {
        // Se llega al estado de origen con el migrator (que no pasa por el guard) para probar la transicion con `app`.
        const id = await commitMigrator(async (c) => {
          const contract = await insertRow(
            c,
            "LeaseContract",
            contractValues(a, {
              propertyId: a.otherPropertyId,
              startDate: "2050-01-01",
              endDate: "2050-12-31",
              ...(from === "draft"
                ? {}
                : {
                    status: from,
                    firstInstallmentPeriod: "2050-01-01",
                    adjustmentAnchor: "2050-01-01",
                    activatedAt: new Date(),
                    ...(from === "terminated"
                      ? { terminatedOn: "2050-06-30", terminationReason: "breach" }
                      : {}),
                  }),
            }),
          );
          if (from !== "draft") {
            await insertRow(c, "LeaseContractOwner", {
              tenantId: a.tenantId,
              contractId: contract,
              personId: a.ownerId,
              shareBp: 10000,
            });
          }
          return contract;
        });
        const sets =
          to === "terminated"
            ? `"status" = 'terminated', "terminatedOn" = '2050-07-01', "terminationReason" = 'breach'`
            : to === "draft"
              ? `"status" = 'draft', "activatedAt" = NULL`
              : to === "active"
                ? `"status" = 'active', "activatedAt" = now(), "firstInstallmentPeriod" = '2050-01-01', "adjustmentAnchor" = '2050-01-01'`
                : `"status" = '${to}'`;
        await expectFails(
          commitAs(a.tenantId, (c) =>
            c.query(`UPDATE "LeaseContract" SET ${sets} WHERE "id" = $1 AND "tenantId" = $2`, [
              id,
              a.tenantId,
            ]),
          ),
          "23514",
          "LeaseContract_status_transition_check",
        );
      });

      it("el numero, la moneda y la fecha de alta no cambian; la activacion y la rescision no se reescriben", async () => {
        const id = await activeContract(a, {
          propertyId: a.otherPropertyId,
          startDate: "2043-01-01",
          endDate: "2043-12-31",
        });
        const update = (sets: string, params: unknown[] = []) =>
          commitAs(a.tenantId, (c) =>
            c.query(`UPDATE "LeaseContract" SET ${sets} WHERE "id" = $1 AND "tenantId" = $2`, [
              id,
              a.tenantId,
              ...params,
            ]),
          );
        await expectFails(
          update(`"number" = "number" + 1000`),
          "23514",
          "LeaseContract_immutable_columns_check",
        );
        await expectFails(
          update(`"currency" = 'USD'`),
          "23514",
          "LeaseContract_immutable_columns_check",
        );
        await expectFails(
          update(`"createdAt" = now() + interval '1 day'`),
          "23514",
          "LeaseContract_immutable_columns_check",
        );
        await expectFails(
          update(`"activatedAt" = now() + interval '1 day'`),
          "23514",
          "LeaseContract_activation_immutable_check",
        );
        // El alquiler vigente, el ancla y el estado del deposito si se actualizan en un contrato activo.
        await update(
          `"currentRentAmount" = 275000, "currentRentFrom" = '2043-07-01', "depositAmount" = 250000, "depositStatus" = 'held'`,
        );
        await update(
          `"status" = 'terminated', "terminatedOn" = '2043-08-31', "terminationReason" = 'other'`,
        );
        await expectFails(
          update(`"terminatedOn" = '2043-09-30'`),
          "23514",
          "LeaseContract_termination_immutable_check",
        );
      });

      it("DELETE solo en borrador (con sus hijos por cascada); un contrato activado no se borra", async () => {
        const draft = await draftContract(a, {
          propertyId: a.otherPropertyId,
          startDate: "2044-01-01",
          endDate: "2044-12-31",
        });
        await commitAs(a.tenantId, async (c) => {
          await insertRow(c, "LeaseContractOwner", {
            tenantId: a.tenantId,
            contractId: draft,
            personId: a.ownerId,
            shareBp: 10000,
          });
          await insertRow(c, "LeaseContractGuarantor", {
            tenantId: a.tenantId,
            contractId: draft,
            personId: a.guarantorId,
          });
          await insertRow(c, "ContractLineTemplate", {
            tenantId: a.tenantId,
            contractId: draft,
            kind: "expenses",
            description: "Expensas",
            fromPeriod: "2044-01-01",
          });
        });
        await commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "LeaseContract" WHERE "id" = $1 AND "tenantId" = $2`, [
            draft,
            a.tenantId,
          ]),
        );
        for (const table of [
          "LeaseContractOwner",
          "LeaseContractGuarantor",
          "ContractLineTemplate",
        ]) {
          expect(
            await scalar<number>(
              `SELECT count(*)::int AS v FROM "${table}" WHERE "contractId" = $1`,
              [draft],
            ),
            table,
          ).toBe(0);
        }
        const active = await activeContract(a, {
          propertyId: a.otherPropertyId,
          startDate: "2045-01-01",
          endDate: "2045-12-31",
        });
        await expectFails(
          commitAs(a.tenantId, (c) =>
            c.query(`DELETE FROM "LeaseContract" WHERE "id" = $1 AND "tenantId" = $2`, [
              active,
              a.tenantId,
            ]),
          ),
          "23514",
          "LeaseContract_delete_draft_check",
        );
      });
    });

    it("un contrato activado sin propietarios que sumen 10000 no se confirma (INV-08, 23514)", async () => {
      await expectFails(
        commitAs(a.tenantId, async (c) => {
          const id = await insertRow(
            c,
            "LeaseContract",
            contractValues(a, {
              propertyId: a.otherPropertyId,
              startDate: "2046-01-01",
              endDate: "2046-12-31",
            }),
          );
          await c.query(
            `UPDATE "LeaseContract" SET "status" = 'active', "activatedAt" = now(), "firstInstallmentPeriod" = '2046-01-01',
               "adjustmentAnchor" = '2046-01-01' WHERE "id" = $1 AND "tenantId" = $2`,
            [id, a.tenantId],
          );
        }),
        "23514",
        "LeaseContract_owners_sum_check",
      );
    });
  });

  describe("LeaseContractOwner, LeaseContractGuarantor y ContractLineTemplate", () => {
    it("propietarios al firmar: la suma debe ser 10000 al confirmar y cada persona debe tener el rol owner", async () => {
      const draft = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2047-01-01",
        endDate: "2047-12-31",
      });
      const owner = (personId: string, shareBp: number) => ({
        tenantId: a.tenantId,
        contractId: draft,
        personId,
        shareBp,
      });
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractOwner", owner(a.ownerId, 9000))),
        "23514",
        "LeaseContractOwner_share_sum_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractOwner", owner(a.lesseeId, 10000))),
        "23514",
        "LeaseContractOwner_person_role_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractOwner", owner(a.ownerId, 0))),
        "23514",
        "LeaseContractOwner_shareBp_check",
      );
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "LeaseContractOwner", owner(a.ownerId, 2500));
        await insertRow(c, "LeaseContractOwner", owner(a.owner2Id, 7500));
      });
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractOwner", owner(a.ownerId, 100))),
        "23505",
        "LeaseContractOwner_tenant_contract_person_key",
      );
    });

    it("desde la activacion los propietarios al firmar son inmutables (alta, cambio y baja), pero no el del contrato en borrador", async () => {
      const active = await activeContract(
        a,
        { propertyId: a.otherPropertyId, startDate: "2048-01-01", endDate: "2048-12-31" },
        [a.ownerId, a.owner2Id],
      );
      const row = (
        await migrator.query<{ id: string }>(
          `SELECT "id" FROM "LeaseContractOwner" WHERE "contractId" = $1 LIMIT 1`,
          [active],
        )
      ).rows[0]!;
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "LeaseContractOwner" SET "shareBp" = "shareBp" WHERE "id" = $1 AND "tenantId" = $2`,
            [row.id, a.tenantId],
          ),
        ),
        "23514",
        "LeaseContractOwner_contract_status_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "LeaseContractOwner" WHERE "id" = $1 AND "tenantId" = $2`, [
            row.id,
            a.tenantId,
          ]),
        ),
        "23514",
        "LeaseContractOwner_contract_status_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LeaseContractOwner", {
            tenantId: a.tenantId,
            contractId: active,
            personId: a.lesseeId,
            shareBp: 1,
          }),
        ),
        "23514",
        "LeaseContractOwner_contract_status_check",
      );
    });

    it("un registro no cambia de contrato", async () => {
      const draftOne = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2052-01-01",
        endDate: "2052-12-31",
      });
      const draftTwo = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2053-01-01",
        endDate: "2053-12-31",
      });
      const id = await commitAs(a.tenantId, (c) =>
        insertRow(c, "LeaseContractGuarantor", {
          tenantId: a.tenantId,
          contractId: draftOne,
          personId: a.guarantorId,
        }),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "LeaseContractGuarantor" SET "contractId" = $3 WHERE "id" = $1 AND "tenantId" = $2`,
            [id, a.tenantId, draftTwo],
          ),
        ),
        "23514",
        "LeaseContractGuarantor_contract_immutable_check",
      );
    });

    it("garantes: se agregan y quitan en borrador y activo, no en un contrato finalizado ni rescindido; rol guarantor", async () => {
      const active = await activeContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2054-01-01",
        endDate: "2054-12-31",
      });
      const guarantor = (personId: string) => ({
        tenantId: a.tenantId,
        contractId: active,
        personId,
      });
      const id = await commitAs(a.tenantId, (c) =>
        insertRow(c, "LeaseContractGuarantor", guarantor(a.guarantorId)),
      );
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractGuarantor", guarantor(a.lesseeId))),
        "23514",
        "LeaseContractGuarantor_person_role_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LeaseContractGuarantor", guarantor(a.guarantorId)),
        ),
        "23505",
        "LeaseContractGuarantor_tenant_contract_person_key",
      );
      await commitAs(a.tenantId, (c) =>
        c.query(`DELETE FROM "LeaseContractGuarantor" WHERE "id" = $1 AND "tenantId" = $2`, [
          id,
          a.tenantId,
        ]),
      );
      await commitAs(a.tenantId, (c) =>
        insertRow(c, "LeaseContractGuarantor", guarantor(a.guarantorId)),
      );
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = $1 AND "tenantId" = $2`,
          [active, a.tenantId],
        ),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `DELETE FROM "LeaseContractGuarantor" WHERE "contractId" = $1 AND "tenantId" = $2`,
            [active, a.tenantId],
          ),
        ),
        "23514",
        "LeaseContractGuarantor_contract_status_check",
      );
      const other = await commitMigrator((c) => insertRow(c, "Person", person(a, ["guarantor"])));
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "LeaseContractGuarantor", guarantor(other))),
        "23514",
        "LeaseContractGuarantor_contract_status_check",
      );
    });

    it("cargos programados: CHECK de tipo, descripcion, monto y periodos; DELETE solo con el contrato en borrador", async () => {
      const draft = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2055-01-01",
        endDate: "2055-12-31",
      });
      const template = (extra: Record<string, unknown> = {}) => ({
        tenantId: a.tenantId,
        contractId: draft,
        kind: "expenses",
        description: "Expensas ordinarias",
        fromPeriod: "2055-01-01",
        ...extra,
      });
      const insert = (extra: Record<string, unknown> = {}) =>
        commitAs(a.tenantId, (c) => insertRow(c, "ContractLineTemplate", template(extra)));
      await insert();
      await insert({ amount: 15000, kind: "discount", toPeriod: "2055-01-01" });
      await expectFails(insert({ kind: "rent" }), "23514", "ContractLineTemplate_kind_check");
      await expectFails(
        insert({ description: "" }),
        "23514",
        "ContractLineTemplate_description_check",
      );
      await expectFails(
        insert({ description: "x".repeat(81) }),
        "23514",
        "ContractLineTemplate_description_check",
      );
      await expectFails(insert({ amount: 0 }), "23514", "ContractLineTemplate_amount_check");
      await expectFails(
        insert({ fromPeriod: "2055-01-15" }),
        "23514",
        "ContractLineTemplate_periods_check",
      );
      await expectFails(
        insert({ toPeriod: "2055-02-10" }),
        "23514",
        "ContractLineTemplate_periods_check",
      );
      await expectFails(
        insert({ toPeriod: "2054-12-01" }),
        "23514",
        "ContractLineTemplate_periods_check",
      );

      const active = await activeContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2056-01-01",
        endDate: "2056-12-31",
      });
      const id = await commitAs(a.tenantId, (c) =>
        insertRow(
          c,
          "ContractLineTemplate",
          template({ contractId: active, fromPeriod: "2056-01-01" }),
        ),
      );
      // En un contrato activo se agregan y se editan (el cargo termina), pero no se borran.
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "ContractLineTemplate" SET "toPeriod" = '2056-06-01' WHERE "id" = $1 AND "tenantId" = $2`,
          [id, a.tenantId],
        ),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "ContractLineTemplate" WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
          ]),
        ),
        "23514",
        "ContractLineTemplate_contract_status_check",
      );
    });

    it("SEC-21: los hijos de un contrato de otro tenant fallan con 23503", async () => {
      const foreign = await draftContract(b, {
        propertyId: b.otherPropertyId,
        startDate: "2057-01-01",
        endDate: "2057-12-31",
      });
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LeaseContractOwner", {
            tenantId: a.tenantId,
            contractId: foreign,
            personId: a.ownerId,
            shareBp: 10000,
          }),
        ),
        "23503",
        "LeaseContractOwner_contract_fkey",
      );
      const own = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2058-01-01",
        endDate: "2058-12-31",
      });
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LeaseContractOwner", {
            tenantId: a.tenantId,
            contractId: own,
            personId: b.ownerId,
            shareBp: 10000,
          }),
        ),
        "23503",
        "LeaseContractOwner_person_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LeaseContractGuarantor", {
            tenantId: a.tenantId,
            contractId: own,
            personId: b.guarantorId,
          }),
        ),
        "23503",
        "LeaseContractGuarantor_person_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "ContractLineTemplate", {
            tenantId: a.tenantId,
            contractId: foreign,
            kind: "charge",
            description: "x",
            fromPeriod: "2057-01-01",
          }),
        ),
        "23503",
        "ContractLineTemplate_contract_fkey",
      );
    });
  });

  describe("Document", () => {
    const doc = (w: World, extra: Record<string, unknown> = {}): Record<string, unknown> => {
      const id = randomUUID();
      return {
        id,
        tenantId: w.tenantId,
        kind: "contract",
        ownerType: "lease_contract",
        ownerId: randomUUID(),
        fileName: "contrato firmado.pdf",
        mimeType: "application/pdf",
        sizeBytes: 2048,
        storageKey: `tenants/${w.tenantId}/documents/${id}`,
        uploadedBy: w.userId,
        ...extra,
      };
    };
    const insert = (values: Record<string, unknown>) =>
      commitAs(a.tenantId, (c) => insertRow(c, "Document", values));
    const HASH = "a".repeat(64);

    it("nace pendiente, se verifica (hash, tamano y tipo) y queda disponible", async () => {
      const values = doc(a);
      const id = await insert(values);
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "Document" WHERE "id" = $1`, [id]),
      ).toBe("pending");
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Document" SET "status" = 'available', "sha256" = $3, "sizeBytes" = 4096, "mimeType" = 'image/png'
           WHERE "id" = $1 AND "tenantId" = $2`,
          [id, a.tenantId, HASH],
        ),
      );
    });

    it.each<[string, Record<string, unknown>, string]>([
      ["clase", { kind: "foto" }, "Document_kind_check"],
      ["objeto", { ownerType: "lead" }, "Document_ownerType_check"],
      ["nombre vacio", { fileName: "" }, "Document_fileName_check"],
      ["nombre de 121 caracteres", { fileName: "x".repeat(121) }, "Document_fileName_check"],
      ["nombre con barra", { fileName: "a/b.pdf" }, "Document_fileName_check"],
      ["nombre con barra invertida", { fileName: "a\\b.pdf" }, "Document_fileName_check"],
      ["nombre con ..", { fileName: "..hidden.pdf" }, "Document_fileName_check"],
      ["nombre con control", { fileName: "a\u0007b.pdf" }, "Document_fileName_check"],
      ["tipo", { mimeType: "application/zip" }, "Document_mimeType_check"],
      ["tamano 0", { sizeBytes: 0 }, "Document_sizeBytes_check"],
      ["tamano mayor a 10 MB", { sizeBytes: 10 * 1024 * 1024 + 1 }, "Document_sizeBytes_check"],
      ["hash corto", { sha256: "abc" }, "Document_sha256_check"],
      ["hash en mayusculas", { sha256: "A".repeat(64) }, "Document_sha256_check"],
      ["disponible sin hash", { status: "available" }, "Document_sha256_check"],
      ["estado", { status: "archivado", sha256: HASH }, "Document_status_check"],
      ["borrado sin deletedAt", { status: "deleted", sha256: HASH }, "Document_deletedAt_check"],
      ["deletedAt sin estado borrado", { deletedAt: new Date() }, "Document_deletedAt_check"],
    ])("rechaza %s", async (_label, extra, constraint) => {
      await expectFails(insert(doc(a, extra)), "23514", constraint);
    });

    it("la clave de almacenamiento siempre es tenants/<tenantId>/documents/<id> (SEC-24): otra clave no entra", async () => {
      await expectFails(
        insert(doc(a, { storageKey: `tenants/${b.tenantId}/documents/${randomUUID()}` })),
        "23514",
        "Document_storageKey_check",
      );
      const values = doc(a);
      await expectFails(
        insert({ ...values, storageKey: `tenants/${a.tenantId}/documents/${randomUUID()}` }),
        "23514",
        "Document_storageKey_check",
      );
      await expectFails(
        insert({
          ...values,
          storageKey: `tenants/${a.tenantId}/documents/../${String(values.id)}`,
        }),
        "23514",
        "Document_storageKey_check",
      );
    });

    it("SEC-21: uploadedBy de otro tenant falla con 23503", async () => {
      await expectFails(
        insert(doc(a, { uploadedBy: b.userId })),
        "23503",
        "Document_uploadedBy_fkey",
      );
    });

    it("app no borra documentos (42501); solo borrado logico", async () => {
      const id = await insert(doc(a));
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "Document" WHERE "id" = $1 AND "tenantId" = $2`, [id, a.tenantId]),
        ),
        "42501",
      );
    });

    it("transiciones: pending -> available | deleted, available -> deleted; deleted es final", async () => {
      const update = (id: string, sets: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Document" SET ${sets} WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
            ...params,
          ]),
        );
      const pending = await insert(doc(a));
      await update(pending, `"status" = 'deleted', "deletedAt" = now()`);
      await expectFails(
        update(pending, `"status" = 'available', "deletedAt" = NULL, "sha256" = $3`, [HASH]),
        "23514",
        "Document_status_transition_check",
      );
      await expectFails(
        update(pending, `"deletedAt" = now() + interval '1 day'`),
        "23514",
        "Document_deleted_immutable_check",
      );

      const available = await insert(doc(a, { status: "available", sha256: HASH }));
      await expectFails(
        update(available, `"status" = 'pending'`),
        "23514",
        "Document_status_transition_check",
      );
      await update(available, `"status" = 'deleted', "deletedAt" = now()`);
    });

    it("purgedAt solo pasa de NULL a un valor y solo con el documento borrado", async () => {
      const update = (id: string, sets: string) =>
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Document" SET ${sets} WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
          ]),
        );
      const available = await insert(doc(a, { status: "available", sha256: HASH }));
      await expectFails(
        update(available, `"purgedAt" = now()`),
        "23514",
        "Document_purgedAt_transition_check",
      );
      await expectFails(
        insert(doc(a, { status: "available", sha256: HASH, purgedAt: new Date() })),
        "23514",
        "Document_purgedAt_check",
      );
      const deleted = await insert(doc(a, { status: "available", sha256: HASH }));
      await update(deleted, `"status" = 'deleted', "deletedAt" = now()`);
      await update(deleted, `"purgedAt" = now()`);
      await expectFails(
        update(deleted, `"purgedAt" = now() + interval '1 day'`),
        "23514",
        "Document_purgedAt_transition_check",
      );
      await expectFails(
        update(deleted, `"purgedAt" = NULL`),
        "23514",
        "Document_purgedAt_transition_check",
      );
    });

    it("las columnas de identidad no cambian y la verificacion solo se escribe mientras esta pendiente", async () => {
      const update = (id: string, sets: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Document" SET ${sets} WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
            ...params,
          ]),
        );
      const id = await insert(doc(a, { status: "available", sha256: HASH }));
      await expectFails(
        update(id, `"fileName" = 'otro.pdf'`),
        "23514",
        "Document_immutable_columns_check",
      );
      await expectFails(
        update(id, `"kind" = 'other'`),
        "23514",
        "Document_immutable_columns_check",
      );
      await expectFails(
        update(id, `"ownerId" = gen_random_uuid()`),
        "23514",
        "Document_immutable_columns_check",
      );
      await expectFails(
        update(id, `"uploadedBy" = $3`, [a.ownerId]),
        "23514",
        "Document_immutable_columns_check",
      );
      await expectFails(
        update(id, `"sha256" = $3`, ["b".repeat(64)]),
        "23514",
        "Document_verification_immutable_check",
      );
      await expectFails(
        update(id, `"sizeBytes" = 1`),
        "23514",
        "Document_verification_immutable_check",
      );
    });
  });

  describe("LedgerAccount: FK compuestas hacia Person y LeaseContract (SEC-21, hallazgo 8 de GM1)", () => {
    const account = (w: World, extra: Record<string, unknown>) => ({
      tenantId: w.tenantId,
      type: "liability",
      normalBalance: "credit",
      currency: "ARS",
      ...extra,
    });

    it("la cuenta de una persona o de un contrato propios se crea", async () => {
      const contractId = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2059-01-01",
        endDate: "2059-12-31",
      });
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "LedgerAccount", account(a, { code: "2.1", personId: a.ownerId }));
        await insertRow(c, "LedgerAccount", {
          ...account(a, { code: "1.4", contractId }),
          type: "asset",
          normalBalance: "debit",
        });
      });
    });

    it("una persona de OTRO tenant no se puede referenciar (23503) aunque se conozca su UUID", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LedgerAccount", account(a, { code: "2.1", personId: b.ownerId })),
        ),
        "23503",
        "LedgerAccount_person_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LedgerAccount", account(a, { code: "2.1", personId: randomUUID() })),
        ),
        "23503",
        "LedgerAccount_person_fkey",
      );
    });

    it("un contrato de OTRO tenant no se puede referenciar (23503)", async () => {
      const foreign = await draftContract(b, {
        propertyId: b.otherPropertyId,
        startDate: "2060-01-01",
        endDate: "2060-12-31",
      });
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "LedgerAccount", {
            ...account(a, { code: "1.4", contractId: foreign }),
            type: "asset",
            normalBalance: "debit",
          }),
        ),
        "23503",
        "LedgerAccount_contract_fkey",
      );
    });

    it("una persona con cuenta contable no se puede borrar (no hay DELETE) y un contrato con cuenta no se borra (FK)", async () => {
      const contractId = await draftContract(a, {
        propertyId: a.otherPropertyId,
        startDate: "2061-01-01",
        endDate: "2061-12-31",
      });
      await commitAs(a.tenantId, (c) =>
        insertRow(c, "LedgerAccount", {
          ...account(a, { code: "1.4", contractId }),
          type: "asset",
          normalBalance: "debit",
        }),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "LeaseContract" WHERE "id" = $1 AND "tenantId" = $2`, [
            contractId,
            a.tenantId,
          ]),
        ),
        "23503",
      );
    });
  });

  describe("modelos Sequelize", () => {
    it("los siete modelos leen y escriben bajo el guard del ORM con el contexto del tenant", async () => {
      const created = await withTenantContext(appSequelize, a.tenantId, async () => {
        const model = await PersonModel.create({
          tenantId: a.tenantId,
          kind: "legal",
          name: "Inmobiliaria Modelo SRL",
          roles: ["supplier"],
        });
        const person = await PersonModel.findOne({ where: { id: model.id, tenantId: a.tenantId } });
        const contract = await LeaseContractModel.create({
          tenantId: a.tenantId,
          number: 9_100_000,
          propertyId: a.otherPropertyId,
          lesseeId: a.lesseeId,
          regime: "dnu70_2023",
          startDate: "2062-01-01",
          endDate: "2062-12-31",
          currency: "USD",
          baseRentAmount: 1_000_00n,
          currentRentAmount: 1_000_00n,
          indexType: "none",
          dueDay: 5,
          lateFeeDailyBp: 0,
          lateFeeDestination: "agency",
          adminFeeBp: 0,
          adminFeeBase: "rent",
        });
        await LeaseContractOwnerModel.create({
          tenantId: a.tenantId,
          contractId: contract.id,
          personId: a.ownerId,
          shareBp: 10000,
        });
        await LeaseContractGuarantorModel.create({
          tenantId: a.tenantId,
          contractId: contract.id,
          personId: a.guarantorId,
        });
        await ContractLineTemplateModel.create({
          tenantId: a.tenantId,
          contractId: contract.id,
          kind: "charge",
          description: "Cargo",
          amount: 5_000n,
          fromPeriod: "2062-01-01",
        });
        const reloaded = await LeaseContractModel.findOne({
          where: { id: contract.id, tenantId: a.tenantId },
        });
        const template = await ContractLineTemplateModel.findOne({
          where: { contractId: contract.id, tenantId: a.tenantId },
        });
        const documentId = randomUUID();
        const document = await DocumentModel.create({
          id: documentId,
          tenantId: a.tenantId,
          kind: "other",
          ownerType: "person",
          ownerId: model.id,
          fileName: "dni.png",
          mimeType: "image/png",
          sizeBytes: 321,
          storageKey: `tenants/${a.tenantId}/documents/${documentId}`,
          uploadedBy: a.userId,
        });
        const doc = await DocumentModel.findOne({
          where: { id: document.id, tenantId: a.tenantId },
        });
        return { person, reloaded, template, doc };
      });
      expect(created.person?.roles).toEqual(["supplier"]);
      expect(created.reloaded?.baseRentAmount).toBe(100_000n);
      expect(created.reloaded?.status).toBe("draft");
      expect(created.reloaded?.indexLagMonths).toBe(2);
      expect(created.reloaded?.depositAmount).toBe(0n);
      expect(created.template?.amount).toBe(5_000n);
      expect(created.doc?.sizeBytes).toBe(321);
      expect(created.doc?.status).toBe("pending");
      expect(PropertyOwnerModel.getTableName()).toBe("PropertyOwner");
    });
  });

  describe("down / up", () => {
    it("down quita las siete tablas, las funciones y las FK de LedgerAccount aun con datos; up los restaura (063 intacta)", async () => {
      const api = createMigrator(sequelize);
      const toRevert = revertedDownTo(NAME);
      expect(toRevert.at(-1)).toBe(NAME);
      const reverted = await api.down({ step: toRevert.length });
      expect(reverted.map((m) => m.name)).toEqual(toRevert);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1)`, [
          [...TABLES],
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE proname = ANY($1)`, [
          FUNCTIONS,
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname IN ('LedgerAccount_person_fkey','LedgerAccount_contract_fkey')`,
        ),
      ).toBe(0);
      // La 063 sigue entera: sus tablas y su vista siguen ahi.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = 'LedgerAccount' AND relkind = 'r'`,
        ),
      ).toBe(1);
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );

      // `down` destruye a las personas y los contratos: una cuenta contable que apuntaba a ellos queda huerfana y la FK no se puede
      // volver a crear. Es una reversion de desarrollo (sin movimientos); aca se limpian esas cuentas antes de reaplicar.
      await migrator.query(
        `DELETE FROM "LedgerAccount" WHERE "personId" IS NOT NULL OR "contractId" IS NOT NULL`,
      );

      const applied = await api.up();
      expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`,
          [[...TABLES]],
        ),
      ).toBe(TABLES.length);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname IN ('LedgerAccount_person_fkey','LedgerAccount_contract_fkey')`,
        ),
      ).toBe(2);
      // Restaurada, la suma de porcentajes y el solapamiento siguen activos y diferidos donde corresponde.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger WHERE tgname = 'PropertyOwner_share_sum' AND tgdeferrable AND tginitdeferred AND tgenabled = 'A'`,
        ),
      ).toBe(1);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname = 'LeaseContract_no_overlap'`,
        ),
      ).toBe(1);
    });
  });
});
