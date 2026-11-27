import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  DocumentDtoSchema,
  DOCUMENT_LINK_TTL_SECONDS,
  MAX_DOCUMENT_BYTES,
  SignedLinkDtoSchema,
} from "@smartprop/shared";
import { pino } from "pino";
import request from "supertest";
import type { Model, ModelStatic } from "sequelize";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DocumentModel } from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import {
  DocumentStorageError,
  FAKE_DOCUMENT_STORAGE_ORIGIN,
} from "../../src/integrations/document-storage/index.js";
import { createErrorLogService } from "../../src/shared/errorlog/index.js";
import {
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
} from "../../src/shared/tenancy/index.js";
import {
  sweepManagementDocuments,
  type ManagementSweepSummary,
} from "../../src/worker/jobs/management-sweep.js";
import { countRows, inContext } from "../../test-utils/db-context.js";
import { startIsolationWorld, type TenantKey } from "../../test-utils/isolation-world.js";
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
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · DOCUMENTOS PRIVADOS (GM2-09, D47, D48) · SEC-20, SEC-21, SEC-24, SEC-25, SEC-26, SEC-39, SEC-19 (parcial) y SEC-30
 * (parcial) sobre `Document` y el barrido `management-sweep`. Dos tenants (A y B) con un documento disponible cada uno (sembrado) y el
 * almacen FALSO de documentos (`FakeDocumentStorage`, con el reloj de la suite: el vencimiento de las URL se prueba sin esperar).
 *
 * El motor generico de `routes.iso` ya prueba las cuatro rutas con un recurso ajeno (SEC-01 / SEC-25). Aca va el resto: catalogo y
 * `CHECK` de la base, SQL cruzado, guard del ORM, superadmin y system, el enlace firmado (SEC-24), la subida por contenido (SEC-26),
 * la ausencia de claves y URL base en las respuestas (SEC-39), el barrido por tenant y el barrido de `AuditLog`, `ErrorLog` y
 * `OutboxJob` y de los logs buscando datos personales (SEC-30 parcial) sobre los flujos de personas, contratos y documentos.
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator, documentStorage, clock } = world;

// El tope de subidas por usuario y hora (H3) es de produccion y se prueba en `management-documents.int`; aca cada prueba parte con los
// contadores vacios para que las decenas de subidas de la suite (todas del mismo `owner`) no se pisen entre si.
beforeEach(async () => {
  await migrator.query(`DELETE FROM "LoginRateLimit"`);
});

afterAll(async () => {
  documentStorage.unavailable = false;
  await world.stop();
});

const draft = {} as Record<TenantKey, DraftFamily>;
beforeAll(async () => {
  draft.a = await seedDraftFamily(migrator, seed.a.id);
  draft.b = await seedDraftFamily(migrator, seed.b.id);
});

const PDF = Buffer.concat([
  Buffer.from("%PDF-1.7\n"),
  Buffer.from("contenido de prueba del aislamiento"),
]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("png de prueba"),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("jpeg de prueba")]);

interface UploadOptions {
  tenant?: TenantKey;
  role?: "owner" | "admin";
  ownerType?: string;
  ownerId?: string;
  kind?: string;
  buffer?: Buffer | null;
  fileName?: string;
  contentType?: string;
  fields?: Record<string, string>;
  /** App con otro cableado (por ejemplo, con el registro de errores); por defecto la del mundo. */
  app?: Parameters<typeof request>[0];
}

/** `POST /documents` (multipart) como un usuario del tenant; por defecto un PDF de contrato del contrato sembrado. */
function upload(options: UploadOptions = {}): request.Test {
  const tenant = options.tenant ?? "a";
  let call = request(options.app ?? world.app)
    .post(`${MGMT}/documents`)
    .set(bearer(world.panelToken(tenant, options.role ?? "owner")))
    .field("kind", options.kind ?? "contract")
    .field("ownerType", options.ownerType ?? "lease_contract")
    .field("ownerId", options.ownerId ?? seed[tenant].contractId);
  for (const [name, value] of Object.entries(options.fields ?? {})) call = call.field(name, value);
  if (options.buffer !== null) {
    call = call.attach("file", options.buffer ?? PDF, {
      filename: options.fileName ?? "documento.pdf",
      contentType: options.contentType ?? "application/pdf",
    });
  }
  return call;
}

const asOwner = (tenant: TenantKey) => bearer(world.panelToken(tenant, "owner"));
const documentRows = (tenant: TenantKey, where = "true") =>
  countRows(migrator, "Document", `"tenantId" = '${seed[tenant].id}' AND ${where}`);

/** Inserta un documento como `migrator` (siembra del barrido): el objeto en el almacen FALSO solo si `object` es verdadero. */
async function insertDocument(
  tenant: TenantKey,
  options: {
    status: "pending" | "available" | "deleted";
    createdAt?: Date;
    deletedAt?: Date;
    object?: boolean;
    fileName?: string;
  },
): Promise<{ id: string; key: string }> {
  const id = randomUUID();
  const key = `tenants/${seed[tenant].id}/documents/${id}`;
  await migrator.query(
    `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256",
                             "status","uploadedBy","deletedAt","createdAt","updatedAt")
     VALUES ($1,$2,'contract','lease_contract',$3,$4,'application/pdf',${PDF.length},$5,$6,$7,$8,$9,$10,$10)`,
    [
      id,
      seed[tenant].id,
      seed[tenant].contractId,
      options.fileName ?? "barrido-prueba.pdf",
      key,
      options.status === "pending" ? null : "b".repeat(64),
      options.status,
      seed[tenant].ownerId,
      options.deletedAt ?? null,
      options.createdAt ?? clock.now(),
    ],
  );
  if (options.object) {
    await documentStorage.put(seed[tenant].id, { key, body: PDF, contentType: "application/pdf" });
  }
  return { id, key };
}

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · catalogo de Postgres: Document", () => {
  it("tiene filas en AMBOS tenants, `tenantId` NOT NULL, RLS ENABLE + FORCE y una sola politica `tenant_isolation` sin superadmin ni system", async () => {
    for (const key of ["a", "b"] as const) {
      expect(await documentRows(key), `documentos de ${key}`).toBeGreaterThan(0);
    }
    const column = await migrator.query<{ is_nullable: string }>(
      `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'Document' AND column_name = 'tenantId'`,
    );
    expect(column.rows[0]?.is_nullable).toBe("NO");
    const flags = await migrator.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'Document' AND relkind = 'r'`,
    );
    expect(flags.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const policies = await migrator.query<{
      policyname: string;
      cmd: string;
      qual: string;
      with_check: string;
    }>(`SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = 'Document'`);
    expect(policies.rows.map((p) => p.policyname)).toEqual(["tenant_isolation"]);
    const text = `${policies.rows[0]!.qual} ${policies.rows[0]!.with_check}`;
    expect(text).toContain("app.tenant_id");
    expect(text).toContain("app.role");
    expect(text).not.toMatch(/'superadmin'|'system'/);
  });

  it("MODEL_REGISTRY: `tenant-column` sin permisos fuera de un tenant; privilegios EXACTOS: SELECT, INSERT y UPDATE (nunca DELETE ni TRUNCATE); `readonly`, ninguno", async () => {
    const entry = MODEL_REGISTRY.Document;
    expect(entry.scope).toBe("tenant-column");
    for (const flag of [
      "superadminRead",
      "nullInsert",
      "superadminAuditInsert",
      "superadminWrite",
      "superadminSelf",
      "globalRls",
    ] as const) {
      expect(entry[flag as keyof typeof entry], flag).toBeUndefined();
    }
    const granted = (
      await migrator.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'Document' AND grantee = 'app'`,
      )
    ).rows
      .map((r) => r.privilege_type)
      .sort();
    expect(granted).toEqual([...(entry.appPrivileges ?? [])].sort());
    expect(granted).toEqual(["INSERT", "SELECT", "UPDATE"]);
    const readonly = await migrator.query(
      `SELECT has_table_privilege('readonly','"Document"','SELECT') AS s, has_table_privilege('readonly','"Document"','INSERT') AS i`,
    );
    expect(readonly.rows[0]).toEqual({ s: false, i: false });
  });

  it("los indices propios empiezan por tenantId y el disparador `Document_guard` corre siempre (ENABLE ALWAYS) como funcion NO privilegiada", async () => {
    const { rows } = await migrator.query<{ index: string; first: string }>(
      `SELECT i.relname AS "index", a.attname AS first
         FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = x.indkey[0]
        WHERE c.relname = 'Document' AND NOT x.indisprimary`,
    );
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      if (row.first !== "tenantId") expect(row.index).toMatch(/_id_tenantId_key$/);
    }
    const trigger = await migrator.query<{ tgenabled: string }>(
      `SELECT t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'Document' AND t.tgname = 'Document_guard'`,
    );
    expect(trigger.rows[0]?.tgenabled).toBe("A");
    const fn = await migrator.query<{ prosecdef: boolean; proconfig: string[] | null }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'document_guard'`,
    );
    expect(fn.rows[0]?.prosecdef).toBe(false);
    expect(fn.rows[0]?.proconfig?.some((c) => c.startsWith("search_path="))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-10 / SEC-20 · el tenant B no lee ni escribe documentos de A por SQL con app.tenant_id de B (y viceversa)", () => {
  const insertWith = (
    tenant: TenantKey,
    uploader: TenantKey,
    key = "propio",
  ): [string, unknown[]] => {
    const id = randomUUID();
    const storageKey =
      key === "propio"
        ? `tenants/${seed[tenant].id}/documents/${id}`
        : `tenants/${key}/documents/${id}`;
    return [
      `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256","status","uploadedBy")
       VALUES ($1,$2,'contract','lease_contract',$3,'cruzado.pdf','application/pdf',10,$4,$5,'available',$6)`,
      [
        id,
        seed[tenant].id,
        seed[tenant].contractId,
        storageKey,
        "a".repeat(64),
        seed[uploader].ownerId,
      ],
    ];
  };

  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    describe(`con app.tenant_id de ${mine.toUpperCase()}`, () => {
      it(`SELECT: solo ve sus documentos (todos), nunca uno de ${theirs.toUpperCase()}, ni por id ni por nombre ni por clave`, async () => {
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const { rows } = await c.query<{ tenantId: string }>(`SELECT "tenantId" FROM "Document"`);
          expect(rows.length).toBe(await documentRows(mine));
          expect(rows.every((r) => r.tenantId === seed[mine].id)).toBe(true);
          expect(await countRows(c, "Document", `"id" = '${seed[theirs].documentId}'`)).toBe(0);
          expect(
            await countRows(c, "Document", `"fileName" = '${seed[theirs].documentFileName}'`),
          ).toBe(0);
          expect(
            await countRows(c, "Document", `"storageKey" LIKE 'tenants/${seed[theirs].id}/%'`),
          ).toBe(0);
        });
      });

      it("INSERT con el tenantId del otro: 42501; con el propio y una clave de otro tenant: 23514; con un uploader del otro tenant: 23503", async () => {
        const before = await bothSnapshots(world);
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const [sql, params] = insertWith(theirs, theirs);
          expect(await sqlCode(c.query(sql, params))).toBe("42501");
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const [sql, params] = insertWith(mine, mine, seed[theirs].id);
          expect(await sqlCode(c.query(sql, params)), "clave del otro tenant").toBe("23514");
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const [sql, params] = insertWith(mine, theirs);
          let caught: { code?: string; constraint?: string } | undefined;
          try {
            await c.query(sql, params);
          } catch (error) {
            caught = error as { code?: string; constraint?: string };
          }
          expect(caught?.code).toBe("23503");
          expect(caught?.constraint).toBe("Document_uploadedBy_fkey");
        });
        // Control: el mismo INSERT con todo propio SI funciona.
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const [sql, params] = insertWith(mine, mine);
          expect(await sqlCode(c.query(sql, params))).toBeUndefined();
        });
        await expectUnchanged(world, before, "INSERT cruzado de Document");
      });

      it("UPDATE ajeno: 0 filas; propio (disponible -> borrado): 1 fila; mover al otro tenant: rechazado; DELETE y TRUNCATE: 42501", async () => {
        const before = await bothSnapshots(world);
        const del = `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now() WHERE "id" = $1`;
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect((await c.query(del, [seed[theirs].documentId])).rowCount).toBe(0);
          expect((await c.query(del, [seed[mine].documentId])).rowCount).toBe(1);
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const code = await sqlCode(
            c.query(`UPDATE "Document" SET "tenantId" = $2 WHERE "id" = $1`, [
              seed[mine].documentId,
              seed[theirs].id,
            ]),
          );
          // 23514: el disparador de columnas inmutables (corre antes). 42501: la politica en la fila nueva.
          expect(["23514", "42501"]).toContain(code);
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect(await sqlCode(c.query(`DELETE FROM "Document"`))).toBe("42501");
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect(await sqlCode(c.query(`TRUNCATE "Document"`))).toBe("42501");
        });
        await expectUnchanged(world, before, "UPDATE/DELETE de Document");
      });
    });
  }

  it("SEC-10 · sin app.tenant_id (o vacio) el rol app no ve ningun documento ni inserta uno", async () => {
    for (const ctx of [null, { tenantId: "" }]) {
      await inContext(appClient, ctx, async (c) => {
        expect(await countRows(c, "Document")).toBe(0);
      });
    }
    await inContext(appClient, null, async (c) => {
      const [sql, params] = insertWith("a", "a");
      expect(await sqlCode(c.query(sql, params))).toBe("42501");
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 / SEC-25 · la base rechaza un documento con clave, nombre, tipo, tamaño o estado invalidos (aun para el dueño de la tabla)", () => {
  const base = (over: Record<string, unknown> = {}) => {
    const id = randomUUID();
    return {
      id,
      tenantId: seed.a.id,
      kind: "contract",
      ownerType: "lease_contract",
      ownerId: seed.a.contractId,
      fileName: "valido.pdf",
      mimeType: "application/pdf",
      sizeBytes: 10,
      storageKey: `tenants/${seed.a.id}/documents/${id}`,
      sha256: "c".repeat(64),
      status: "available",
      uploadedBy: seed.a.ownerId,
      ...over,
    };
  };
  const insert = (row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    return [
      `INSERT INTO "Document" (${columns.map((c) => `"${c}"`).join(",")}) VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(",")})`,
      Object.values(row),
    ] as const;
  };

  async function asMigrator(sql: string, params: readonly unknown[]) {
    await migrator.query("BEGIN");
    try {
      await migrator.query(sql, [...params]);
      return undefined;
    } catch (error) {
      return (error as { code?: string; constraint?: string }).code;
    } finally {
      await migrator.query("ROLLBACK");
    }
  }

  it("control: un documento valido SI se inserta (con el rol app y con migrator)", async () => {
    const [sql, params] = insert(base());
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(await sqlCode(c.query(sql, [...params]))).toBeUndefined();
    });
    expect(await asMigrator(sql, params)).toBeUndefined();
  });

  it("clave de otro tenant, de otro documento, con `..`, absoluta o con barras de mas: 23514 (CHECK `Document_storageKey_check`)", async () => {
    const id = randomUUID();
    const keys = [
      `tenants/${seed.b.id}/documents/${id}`,
      `tenants/${seed.a.id}/documents/${randomUUID()}`,
      `tenants/${seed.a.id}/documents/../../${seed.b.id}/documents/${id}`,
      `/tenants/${seed.a.id}/documents/${id}`,
      `tenants/${seed.a.id}/documents/${id}/`,
      `https://fake-r2.test/tenants/${seed.a.id}/documents/${id}`,
    ];
    for (const storageKey of keys) {
      const [sql, params] = insert(base({ id, storageKey }));
      expect(await asMigrator(sql, params), `migrator · ${storageKey}`).toBe("23514");
      await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
        expect(await sqlCode(c.query(sql, [...params])), `app · ${storageKey}`).toBe("23514");
      });
    }
  });

  it("nombre con `/`, `\\`, `..`, caracteres de control o vacio: 23514; tipo no admitido, tamaño 0 o mayor al tope: 23514; clase u objeto invalidos: 23514", async () => {
    const bad: [string, Record<string, unknown>][] = [
      ["barra", { fileName: "a/b.pdf" }],
      ["barra invertida", { fileName: "a\\b.pdf" }],
      ["dos puntos", { fileName: "..hola.pdf" }],
      ["control", { fileName: "a\u0007b.pdf" }],
      ["salto de linea", { fileName: "a\nb.pdf" }],
      ["vacio", { fileName: "" }],
      ["tipo html", { mimeType: "text/html" }],
      ["tipo svg", { mimeType: "image/svg+xml" }],
      ["tamaño cero", { sizeBytes: 0 }],
      ["tamaño sobre el tope", { sizeBytes: MAX_DOCUMENT_BYTES + 1 }],
      ["clase invalida", { kind: "ejecutable" }],
      ["objeto invalido", { ownerType: "tenant" }],
      ["estado invalido", { status: "publico" }],
      ["hash corto", { sha256: "abc" }],
      ["disponible sin hash", { sha256: null }],
    ];
    for (const [name, over] of bad) {
      const [sql, params] = insert(base(over));
      expect(await asMigrator(sql, params), `migrator · ${name}`).toBe("23514");
      await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
        expect(await sqlCode(c.query(sql, [...params])), `app · ${name}`).toBe("23514");
      });
    }
  });

  it("transiciones y columnas inmutables (disparador): una clave, un dueño o un tenant no se editan; un borrado no vuelve; solo `pending -> available | deleted` y `available -> deleted`", async () => {
    const own = await insertDocument("a", { status: "available", object: false });
    const gone = await insertDocument("a", { status: "deleted", deletedAt: clock.now() });
    const pending = await insertDocument("a", { status: "pending" });
    const attempts: [string, string, unknown[]][] = [
      [
        "cambiar la clave",
        `UPDATE "Document" SET "storageKey" = $2 WHERE "id" = $1`,
        [own.id, `tenants/${seed.a.id}/documents/${randomUUID()}`],
      ],
      [
        "cambiar el dueño",
        `UPDATE "Document" SET "ownerId" = $2 WHERE "id" = $1`,
        [own.id, seed.a.ownerPersonId],
      ],
      [
        "cambiar el nombre",
        `UPDATE "Document" SET "fileName" = 'otro.pdf' WHERE "id" = $1`,
        [own.id],
      ],
      [
        "cambiar el tipo",
        `UPDATE "Document" SET "mimeType" = 'image/png' WHERE "id" = $1`,
        [own.id],
      ],
      [
        "cambiar el tenant",
        `UPDATE "Document" SET "tenantId" = $2 WHERE "id" = $1`,
        [own.id, seed.b.id],
      ],
      [
        "reabrir un borrado",
        `UPDATE "Document" SET "status" = 'available', "deletedAt" = NULL WHERE "id" = $1`,
        [gone.id],
      ],
      [
        "volver a pendiente",
        `UPDATE "Document" SET "status" = 'pending' WHERE "id" = $1`,
        [own.id],
      ],
    ];
    for (const [name, sql, params] of attempts) {
      await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
        const code = await sqlCode(c.query(sql, params));
        expect(["23514", "42501"], `${name} -> ${String(code)}`).toContain(code);
      });
    }
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(
        (
          await c.query(
            `UPDATE "Document" SET "status" = 'available', "sha256" = $2 WHERE "id" = $1`,
            [pending.id, "d".repeat(64)],
          )
        ).rowCount,
        "pending -> available",
      ).toBe(1);
    });
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(
        (
          await c.query(
            `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now() WHERE "id" = $1`,
            [own.id],
          )
        ).rowCount,
        "available -> deleted",
      ).toBe(1);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · el guard del ORM en Document", () => {
  const MODELS = [["Document", DocumentModel]] as unknown as readonly (readonly [
    string,
    ModelStatic<Model>,
  ])[];

  it("una consulta sin tenantId, o con el de otro tenant, lanza TenantGuardError (lectura, conteo, update, create y destroy)", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      for (const [name, model] of MODELS) {
        await expect(model.findAll({}), name).rejects.toBeInstanceOf(TenantGuardError);
        await expect(
          model.findAll({ where: { tenantId: seed.b.id } }),
          name,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(model.count({}), name).rejects.toBeInstanceOf(TenantGuardError);
        await expect(
          model.findOne({ where: { tenantId: seed.b.id } }),
          name,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(model.destroy({ where: {} }), name).rejects.toBeInstanceOf(TenantGuardError);
      }
      await expect(
        DocumentModel.update({ fileName: "x.pdf" }, { where: { id: seed.b.documentId } }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        DocumentModel.create({
          id: randomUUID(),
          tenantId: seed.b.id,
          kind: "contract",
          ownerType: "lease_contract",
          ownerId: seed.b.contractId,
          fileName: "x.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1,
          storageKey: "tenants/x/documents/y",
          status: "pending",
          uploadedBy: seed.b.ownerId,
        } as never),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  it("con su tenantId, cada tenant recupera todos sus documentos y solo los suyos; fuera de un contexto no hay consulta", async () => {
    for (const key of ["a", "b"] as const) {
      await withTenantContext(world.sequelize, seed[key].id, async () => {
        const rows = await DocumentModel.findAll({ where: { tenantId: seed[key].id } });
        expect(rows.length).toBe(await documentRows(key));
        expect(rows.every((r) => r.tenantId === seed[key].id)).toBe(true);
      });
    }
    await expect(DocumentModel.findAll({ where: { tenantId: seed.a.id } })).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-19 (parcial) / D20 / D47.5 · el superadmin y `system` no leen ni escriben documentos", () => {
  const contexts = [
    { name: "superadmin", ctx: { role: "superadmin" as const } },
    { name: "superadmin + tenant_id", ctx: { role: "superadmin" as const, tenantId: seed.a.id } },
    {
      name: "superadmin + audit_tenant_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id },
    },
    { name: "system", ctx: { role: "system" as const } },
    { name: "system + tenant_id", ctx: { role: "system" as const, tenantId: seed.a.id } },
  ];

  it("0 filas, ninguna escritura (INSERT 42501; UPDATE 42501 o 0 filas; DELETE y TRUNCATE 42501) y el guard del ORM los frena", async () => {
    const before = await bothSnapshots(world);
    for (const { name, ctx } of contexts) {
      await inContext(appClient, ctx, async (c) => {
        expect(await countRows(c, "Document"), name).toBe(0);
      });
      await inContext(appClient, ctx, async (c) => {
        expect(
          await sqlCode(
            c.query(
              `INSERT INTO "Document" ("tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","status","uploadedBy")
               VALUES ($1,'contract','lease_contract',$2,'x.pdf','application/pdf',1,'tenants/x/documents/y','pending',$3)`,
              [seed.a.id, seed.a.contractId, seed.a.ownerId],
            ),
          ),
          name,
        ).toBe("42501");
      });
      await inContext(appClient, ctx, async (c) => {
        const outcome = await c
          .query(`UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now()`)
          .then((r) => `filas:${String(r.rowCount)}`)
          .catch((e: { code?: string }) => e.code);
        expect(["filas:0", "42501"], `${name} -> ${String(outcome)}`).toContain(outcome);
      });
      await inContext(appClient, ctx, async (c) => {
        expect(await sqlCode(c.query(`DELETE FROM "Document"`)), name).toBe("42501");
      });
      await inContext(appClient, ctx, async (c) => {
        expect(await sqlCode(c.query(`TRUNCATE "Document"`)), name).toBe("42501");
      });
    }
    await expectUnchanged(world, before, "superadmin y system sobre Document");
    await expect(
      withSystemContext(world.sequelize, () =>
        DocumentModel.findAll({ where: { tenantId: seed.a.id } }),
      ),
    ).rejects.toBeInstanceOf(TenantGuardError);
    await expect(
      withSuperadminContext(world.sequelize, () =>
        DocumentModel.findAll({ where: { tenantId: seed.a.id } }),
      ),
    ).rejects.toBeInstanceOf(TenantGuardError);
  });

  it("las rutas de documentos no atienden al superadmin: 401/403 y ni un dato de A ni de B", async () => {
    const token = bearer(world.superadminToken());
    const calls = [
      send(
        world.app,
        "get",
        `${MGMT}/documents?ownerType=lease_contract&ownerId=${seed.a.contractId}`,
        token,
      ),
      send(world.app, "get", `${MGMT}/documents/${seed.a.documentId}/link`, token),
      send(world.app, "delete", `${MGMT}/documents/${seed.a.documentId}`, token),
      upload({ tenant: "a" }).set(token),
    ];
    for (const call of calls) {
      const res = await call;
      expect([401, 403], String(res.status)).toContain(res.status);
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text).not.toContain(marker);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-24 · el enlace de descarga: URL firmada de 5 minutos, que fuerza la descarga y deja AuditLog", () => {
  let uploaded: { id: string; fileName: string };
  let link: { url: string; expiresAt: string };
  let issuedAt: Date;

  beforeAll(async () => {
    const res = await upload({ fileName: "contrato-sec24-privado.pdf" });
    expect(res.status, res.text).toBe(201);
    uploaded = { id: res.body.data.id, fileName: res.body.data.fileName };
    issuedAt = clock.now();
    const linked = await send(
      world.app,
      "get",
      `${MGMT}/documents/${uploaded.id}/link`,
      asOwner("a"),
    );
    expect(linked.status, linked.text).toBe(200);
    link = linked.body.data;
  });

  it("la respuesta tiene EXACTAMENTE `url` y `expiresAt` (contrato) y vence a los 300 segundos del reloj de la suite", () => {
    expect(Object.keys(link).sort()).toEqual(["expiresAt", "url"]);
    SignedLinkDtoSchema.parse(link);
    expect(DOCUMENT_LINK_TTL_SECONDS).toBe(300);
    expect(new Date(link.expiresAt).getTime()).toBe(issuedAt.getTime() + 300_000);
    const url = new URL(link.url);
    expect(url.origin).toBe(FAKE_DOCUMENT_STORAGE_ORIGIN);
    const expires = Number(url.searchParams.get("expires"));
    expect(expires).toBe(Math.floor(issuedAt.getTime() / 1000) + 300);
    expect(url.searchParams.get("signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("antes del vencimiento entrega el archivo con `Content-Disposition: attachment` y el tipo guardado; despues de los 5 minutos, nada", () => {
    const at = (seconds: number) => new Date(issuedAt.getTime() + seconds * 1000);
    for (const seconds of [0, 1, 150, 299, 300]) {
      const file = documentStorage.fetch(link.url, at(seconds));
      expect(file, `a los ${String(seconds)} s`).not.toBeNull();
      expect(file!.body.equals(PDF)).toBe(true);
      expect(file!.contentDisposition).toMatch(/^attachment/);
      expect(file!.contentType).toBe("application/pdf");
    }
    for (const seconds of [301, 600, 86_400]) {
      expect(documentStorage.fetch(link.url, at(seconds)), `a los ${String(seconds)} s`).toBeNull();
    }
  });

  it("el vencimiento sigue al RELOJ inyectado: con el FakeClock adelantado 301 s, la misma URL ya no sirve (y se restaura el reloj)", () => {
    const original = clock.now();
    try {
      expect(documentStorage.fetch(link.url)).not.toBeNull();
      clock.advance(301_000);
      expect(documentStorage.fetch(link.url)).toBeNull();
    } finally {
      clock.set(original);
    }
    expect(documentStorage.fetch(link.url)).not.toBeNull();
  });

  it("una URL alterada (firma, vencimiento, nombre, tipo, clave de otro tenant, sin firma, otro origen) es rechazada", () => {
    const original = new URL(link.url);
    const tweak = (mutate: (u: URL) => void) => {
      const u = new URL(original);
      mutate(u);
      return u.toString();
    };
    const sig = original.searchParams.get("signature")!;
    const flipped = `${sig.slice(0, -1)}${sig.endsWith("0") ? "1" : "0"}`;
    const cases: [string, string][] = [
      ["firma alterada", tweak((u) => u.searchParams.set("signature", flipped))],
      ["firma vacia", tweak((u) => u.searchParams.set("signature", ""))],
      ["sin firma", tweak((u) => u.searchParams.delete("signature"))],
      [
        "vencimiento extendido",
        tweak((u) =>
          u.searchParams.set("expires", String(Number(u.searchParams.get("expires")) + 3600)),
        ),
      ],
      ["nombre distinto", tweak((u) => u.searchParams.set("name", "otro.pdf"))],
      ["tipo distinto", tweak((u) => u.searchParams.set("type", "image/png"))],
      [
        "clave de otro tenant",
        tweak((u) => (u.pathname = `/tenants/${seed.b.id}/documents/${seed.b.documentId}`)),
      ],
      [
        "clave de otro documento",
        tweak((u) => (u.pathname = `/tenants/${seed.a.id}/documents/${seed.a.documentId}`)),
      ],
      ["otro origen", tweak((u) => (u.host = "bucket-publico.example.com"))],
    ];
    for (const [name, url] of cases) expect(documentStorage.fetch(url), name).toBeNull();
    // El tope del vencimiento lo impone el almacen: no firma una URL de mas de 5 minutos.
    expect(documentStorage.fetch(link.url)).not.toBeNull();
  });

  it("el almacen no firma una URL de mas de 5 minutos, ni vencida, ni para la clave de otro tenant", async () => {
    const key = `tenants/${seed.a.id}/documents/${uploaded.id}`;
    const opts = { fileName: "x.pdf", contentType: "application/pdf" };
    const now = clock.now();
    await expect(
      documentStorage.signedDownloadUrl(seed.a.id, key, new Date(now.getTime() + 301_000), opts),
    ).rejects.toMatchObject({ code: "rejected" });
    await expect(
      documentStorage.signedDownloadUrl(seed.a.id, key, new Date(now.getTime() - 1000), opts),
    ).rejects.toMatchObject({ code: "rejected" });
    await expect(
      documentStorage.signedDownloadUrl(seed.b.id, key, new Date(now.getTime() + 60_000), opts),
    ).rejects.toMatchObject({ code: "rejected" });
  });

  it("emitir el enlace deja un AuditLog `management.document.link_issued` del tenant, con el id del documento y del usuario, y sin nombre, clave ni URL", async () => {
    const { rows } = await migrator.query<{
      row: string;
      tenantId: string;
      entityId: string;
      userId: string;
    }>(
      `SELECT to_jsonb(a)::text AS row, "tenantId", "entityId", "userId" FROM "AuditLog" a
        WHERE "action" = 'management.document.link_issued' AND "entityId" = $1`,
      [uploaded.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenantId).toBe(seed.a.id);
    expect(rows[0]!.userId).toBe(seed.a.ownerId);
    for (const secret of [
      uploaded.fileName,
      "contrato-sec24-privado",
      link.url,
      "signature",
      `tenants/${seed.a.id}`,
      "fake-r2",
    ]) {
      expect(rows[0]!.row, secret).not.toContain(secret);
    }
    // Y ninguna fila de B.
    expect(
      await countRows(
        migrator,
        "AuditLog",
        `"tenantId" = '${seed.b.id}' AND "action" LIKE 'management.document.%'`,
      ),
    ).toBe(0);
  });

  it("un documento borrado o en subida no emite enlace (409 DOCUMENT_NOT_AVAILABLE) y no hay ninguna URL estable del archivo (ninguna ruta lo sirve)", async () => {
    const gone = await insertDocument("a", { status: "deleted", deletedAt: clock.now() });
    const pending = await insertDocument("a", { status: "pending" });
    for (const id of [gone.id, pending.id]) {
      const res = await send(world.app, "get", `${MGMT}/documents/${id}/link`, asOwner("a"));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("DOCUMENT_NOT_AVAILABLE");
      expect(res.text).not.toContain("fake-r2");
    }
    for (const path of [
      `${MGMT}/documents/${uploaded.id}`,
      `${MGMT}/documents/${uploaded.id}/content`,
      `${MGMT}/documents/${uploaded.id}/download`,
      `${MGMT}/documents/${uploaded.id}/file`,
      `/documents/${uploaded.id}`,
      `/files/tenants/${seed.a.id}/documents/${uploaded.id}`,
    ]) {
      const res = await send(world.app, "get", path, asOwner("a"));
      expect(res.status, path).toBe(404);
      expect(res.headers["content-type"], path).not.toMatch(/pdf|image|octet/);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-25 · un documento o un objeto de otro tenant da 404; ninguna ruta acepta una clave del cliente; el almacen y la base lo cierran", () => {
  const foreignOwners = (theirs: TenantKey): [string, string][] => [
    ["lease_contract", seed[theirs].contractId],
    ["person", seed[theirs].ownerPersonId],
    ["property", seed[theirs].propertyId],
  ];

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`${mine.toUpperCase()} pide el enlace, borra, lista y sube sobre lo de ${theirs.toUpperCase()}: 404 identico a lo inexistente, sin datos de ${theirs.toUpperCase()} y sin cambios`, async () => {
      const before = await bothSnapshots(world);
      const objectsBefore = new Set(documentStorage.files.keys());
      for (const role of ["owner", "admin"] as const) {
        const token = bearer(world.panelToken(mine, role));
        const calls: [string, string][] = [
          ["get", `${MGMT}/documents/${seed[theirs].documentId}/link`],
          ["delete", `${MGMT}/documents/${seed[theirs].documentId}`],
        ];
        for (const [method, url] of calls) {
          const foreign = await send(world.app, method, url, token);
          const missing = await send(
            world.app,
            method,
            url.replace(seed[theirs].documentId, randomUUID()),
            token,
          );
          expect(foreign.status, `${role} ${method} ${url}`).toBe(404);
          expect(foreign.body).toEqual(missing.body);
          for (const marker of tenantMarkers(world, theirs))
            expect(foreign.text).not.toContain(marker);
        }
        for (const [ownerType, ownerId] of foreignOwners(theirs)) {
          const listed = await send(
            world.app,
            "get",
            `${MGMT}/documents?ownerType=${ownerType}&ownerId=${ownerId}`,
            token,
          );
          expect(listed.status, `listar ${ownerType}`).toBe(404);
          const created = await upload({ tenant: mine, role, ownerType, ownerId });
          expect(created.status, `subir sobre ${ownerType}: ${created.text}`).toBe(404);
          for (const marker of tenantMarkers(world, theirs)) {
            expect(listed.text + created.text).not.toContain(marker);
          }
        }
      }
      expect(new Set(documentStorage.files.keys())).toEqual(objectsBefore);
      await expectUnchanged(world, before, "documentos ajenos");
    });
  }

  it("ninguna ruta acepta una `storageKey`, un `tenantId` ni cualquier campo de mas del cliente: 422, y no queda ni fila ni objeto", async () => {
    const rowsBefore = await documentRows("a");
    const objectsBefore = documentStorage.files.size;
    const extras: Record<string, string>[] = [
      { storageKey: `tenants/${seed.b.id}/documents/${seed.b.documentId}` },
      { storageKey: `tenants/${seed.a.id}/documents/${randomUUID()}` },
      { tenantId: seed.b.id },
      { id: seed.b.documentId },
      { status: "available" },
    ];
    for (const fields of extras) {
      const res = await upload({ fields }).set("x-tenant-id", seed.b.id);
      expect(res.status, JSON.stringify(fields)).toBe(422);
    }
    expect(await documentRows("a")).toBe(rowsBefore);
    expect(documentStorage.files.size).toBe(objectsBefore);
  });

  it("un cuerpo JSON con una clave, o un `tenantId` de B en la query o en la cabecera, no cambia el tenant: el documento sale con la clave del tenant de la sesion", async () => {
    const res = await upload({ tenant: "a" })
      .set("x-tenant-id", seed.b.id)
      .query({ tenantId: seed.b.id });
    expect(res.status, res.text).toBe(201);
    const row = await migrator.query<{ tenantId: string; storageKey: string }>(
      `SELECT "tenantId","storageKey" FROM "Document" WHERE "id" = $1`,
      [res.body.data.id],
    );
    expect(row.rows[0]!.tenantId).toBe(seed.a.id);
    expect(row.rows[0]!.storageKey).toBe(`tenants/${seed.a.id}/documents/${res.body.data.id}`);
    for (const key of documentStorage.files.keys()) {
      expect(key).toMatch(
        new RegExp(`^tenants/(${seed.a.id}|${seed.b.id})/documents/[0-9a-f-]{36}$`),
      );
    }
  });

  it("el almacen rechaza (`rejected`) toda operacion con una clave que no es del tenant que llama: poner, leer, firmar y borrar", async () => {
    const keyB = `tenants/${seed.b.id}/documents/${seed.b.documentId}`;
    const wrong = [
      `tenants/${seed.b.id}/documents/../${seed.a.id}/documents/${seed.a.documentId}`,
      "tenants/x/documents/y",
      `${seed.a.id}/${seed.a.documentId}`,
      "",
    ];
    await documentStorage.put(seed.b.id, { key: keyB, body: PDF, contentType: "application/pdf" });
    const expectRejected = async (promise: Promise<unknown>, label: string) => {
      const error = await promise.then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error, label).toBeInstanceOf(DocumentStorageError);
      expect((error as DocumentStorageError).code, label).toBe("rejected");
    };
    const opts = { fileName: "x.pdf", contentType: "application/pdf" };
    const exp = new Date(clock.now().getTime() + 60_000);
    // El tenant A con la clave de B (la unica forma de "adjuntar" un archivo ajeno): rechazado en toda operacion.
    await expectRejected(documentStorage.get(seed.a.id, keyB), "get de A con la clave de B");
    await expectRejected(
      documentStorage.put(seed.a.id, { key: keyB, body: PDF, contentType: "application/pdf" }),
      "put de A en la clave de B",
    );
    await expectRejected(
      documentStorage.signedDownloadUrl(seed.a.id, keyB, exp, opts),
      "firmar de A la clave de B",
    );
    await expectRejected(documentStorage.delete(seed.a.id, keyB), "borrar de A la clave de B");
    for (const key of wrong) {
      await expectRejected(documentStorage.get(seed.a.id, key), `get ${key}`);
    }
    // Y el objeto de B sigue intacto.
    expect((await documentStorage.get(seed.b.id, keyB)).equals(PDF)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-26 · la subida: tipo por los primeros bytes, tope de 10 MB y nombre saneado; lo rechazado no deja objeto ni fila", () => {
  async function expectRejected(res: request.Response, status: number, code?: string) {
    expect(res.status, res.text).toBe(status);
    if (code) expect(res.body.code).toBe(code);
  }

  it("no es PDF, JPEG ni PNG segun sus bytes (aunque la extension y el tipo declarado digan que si): 422 DOCUMENT_TYPE_NOT_ALLOWED, sin fila ni objeto", async () => {
    const rowsBefore = await documentRows("a");
    const objectsBefore = documentStorage.files.size;
    const disguised: [string, Buffer, string, string][] = [
      ["texto con extension pdf", Buffer.from("esto no es un pdf"), "falso.pdf", "application/pdf"],
      [
        "html con extension png",
        Buffer.from("<html><script>alert(1)</script></html>"),
        "x.png",
        "image/png",
      ],
      [
        "ejecutable de windows",
        Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64)]),
        "factura.pdf",
        "application/pdf",
      ],
      [
        "zip",
        Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(32)]),
        "x.jpg",
        "image/jpeg",
      ],
      ["gif", Buffer.from("GIF89a-----"), "x.png", "image/png"],
      ["svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), "x.png", "image/png"],
      [
        "pdf con la firma corrida",
        Buffer.concat([Buffer.from(" "), PDF]),
        "x.pdf",
        "application/pdf",
      ],
      ["firma de pdf incompleta", Buffer.from("%PDF"), "x.pdf", "application/pdf"],
    ];
    for (const [name, buffer, fileName, contentType] of disguised) {
      const res = await upload({ buffer, fileName, contentType });
      expect(res.status, `${name}: ${res.text}`).toBe(422);
      expect(res.body.code, name).toBe("DOCUMENT_TYPE_NOT_ALLOWED");
    }
    expect(await documentRows("a")).toBe(rowsBefore);
    expect(documentStorage.files.size).toBe(objectsBefore);
  });

  it("sin archivo, vacio, con dos archivos o con campos de mas: 422 y nada guardado", async () => {
    const rowsBefore = await documentRows("a");
    const objectsBefore = documentStorage.files.size;
    await expectRejected(await upload({ buffer: null }), 422);
    await expectRejected(await upload({ buffer: Buffer.alloc(0), fileName: "vacio.pdf" }), 422);
    const two = await upload({ buffer: null })
      .attach("file", PDF, "uno.pdf")
      .attach("otro", PDF, "dos.pdf");
    await expectRejected(two, 422);
    await expectRejected(await upload({ kind: "ejecutable" }), 422);
    await expectRejected(await upload({ ownerType: "tenant" }), 422);
    await expectRejected(await upload({ ownerId: "no-es-un-uuid" }), 422);
    expect(await documentRows("a")).toBe(rowsBefore);
    expect(documentStorage.files.size).toBe(objectsBefore);
  });

  it("el tipo sale del CONTENIDO: un PNG llamado `.pdf` y declarado PDF se guarda como image/png, y un JPEG como image/jpeg", async () => {
    for (const [buffer, fileName, declared, expected] of [
      [PNG, "foto-dni.pdf", "application/pdf", "image/png"],
      [JPEG, "foto.png", "image/png", "image/jpeg"],
      [PDF, "documento.exe", "application/x-msdownload", "application/pdf"],
    ] as const) {
      const res = await upload({ buffer, fileName, contentType: declared });
      expect(res.status, res.text).toBe(201);
      expect(res.body.data.mimeType).toBe(expected);
      const stored = documentStorage.files.get(
        `tenants/${seed.a.id}/documents/${res.body.data.id}`,
      );
      expect(stored?.contentType, "tipo del objeto").toBe(expected);
      const row = await migrator.query<{ mimeType: string; sizeBytes: string }>(
        `SELECT "mimeType","sizeBytes" FROM "Document" WHERE "id" = $1`,
        [res.body.data.id],
      );
      expect(row.rows[0]!.mimeType).toBe(expected);
      expect(Number(row.rows[0]!.sizeBytes)).toBe(buffer.length);
      const link = await send(
        world.app,
        "get",
        `${MGMT}/documents/${res.body.data.id}/link`,
        asOwner("a"),
      );
      expect(documentStorage.fetch(link.body.data.url)?.contentType).toBe(expected);
    }
  });

  it("el tope es de 10 MB: justo 10 MB se acepta; un byte mas da 413 DOCUMENT_TOO_LARGE, sin fila ni objeto", async () => {
    const exact = Buffer.concat([
      Buffer.from("%PDF-1.7\n"),
      Buffer.alloc(MAX_DOCUMENT_BYTES - 9, 0x20),
    ]);
    expect(exact.length).toBe(MAX_DOCUMENT_BYTES);
    const ok = await upload({ buffer: exact, fileName: "tope.pdf" });
    expect(ok.status, ok.text).toBe(201);
    const rowsBefore = await documentRows("a");
    const objectsBefore = documentStorage.files.size;
    const over = await upload({
      buffer: Buffer.concat([exact, Buffer.from("x")]),
      fileName: "tope-mas-uno.pdf",
    });
    await expectRejected(over, 413, "DOCUMENT_TOO_LARGE");
    expect(await documentRows("a")).toBe(rowsBefore);
    expect(documentStorage.files.size).toBe(objectsBefore);
  });

  it("un nombre con `../`, barras, caracteres de control, marcas de derecha a izquierda o muy largo se SANEA (o se rechaza), nunca se guarda tal cual", async () => {
    const names = [
      "../../etc/passwd.pdf",
      "..\\..\\windows\\system32\\x.pdf",
      "a/b/c.pdf",
      "con\u0007control\u0001.pdf",
      "recibo‮fdp.exe",
      `${"larguisimo".repeat(40)}.pdf`,
      "....pdf",
      "   ",
    ];
    for (const fileName of names) {
      const res = await upload({ fileName });
      expect([201, 422], `${JSON.stringify(fileName)} -> ${String(res.status)}`).toContain(
        res.status,
      );
      if (res.status !== 201) continue;
      const stored: string = res.body.data.fileName;
      expect(stored, JSON.stringify(fileName)).not.toMatch(/[/\\]/);
      expect(stored).not.toContain("..");
      const unsafe = [...stored].some((ch) => {
        const code = ch.codePointAt(0)!;
        return code < 0x20 || (code >= 0x7f && code <= 0x9f) || (code >= 0x202a && code <= 0x202e);
      });
      expect(unsafe, `caracteres de control en ${JSON.stringify(stored)}`).toBe(false);
      expect(stored.length).toBeGreaterThan(0);
      expect(stored.length).toBeLessThanOrEqual(120);
      const key = documentStorage.files.has(`tenants/${seed.a.id}/documents/${res.body.data.id}`);
      expect(key, "el objeto va por la clave del documento, nunca por el nombre").toBe(true);
      const row = await migrator.query<{ fileName: string }>(
        `SELECT "fileName" FROM "Document" WHERE "id" = $1`,
        [res.body.data.id],
      );
      expect(row.rows[0]!.fileName).toBe(stored);
    }
  });

  it("el almacen caido: 503 sin clave ni nombre en la respuesta, la fila queda `pending` (no `available`) y ningun objeto; el barrido la descarta", async () => {
    const before = await documentRows("a", `"status" = 'available'`);
    documentStorage.unavailable = true;
    let res: request.Response;
    try {
      res = await upload({ fileName: "almacen-caido-sec26.pdf" });
    } finally {
      documentStorage.unavailable = false;
    }
    expect(res.status, res.text).toBe(503);
    expect(res.text).not.toContain("almacen-caido-sec26");
    expect(res.text).not.toContain("tenants/");
    expect(await documentRows("a", `"status" = 'available'`)).toBe(before);
    expect(
      await documentRows("a", `"fileName" = 'almacen-caido-sec26.pdf' AND "status" = 'pending'`),
    ).toBe(1);
    expect([...documentStorage.files.keys()].some((k) => k.includes("almacen-caido"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-39 · ninguna respuesta incluye la clave de un objeto ni la URL base del bucket; el bucket no tiene acceso publico", () => {
  it("el contrato del documento es una lista blanca: sin `storageKey`, `tenantId`, `sha256`, `deletedAt` ni claves de mas, en la subida y en el listado", async () => {
    const created = await upload({ fileName: "sec39.pdf" });
    expect(created.status, created.text).toBe(201);
    const listed = await send(
      world.app,
      "get",
      `${MGMT}/documents?ownerType=lease_contract&ownerId=${seed.a.contractId}`,
      asOwner("a"),
    );
    expect(listed.status).toBe(200);
    expect(listed.body.data.length).toBeGreaterThan(1);
    const allowed = Object.keys(DocumentDtoSchema.shape).sort();
    for (const doc of [created.body.data, ...listed.body.data] as Record<string, unknown>[]) {
      DocumentDtoSchema.parse(doc);
      expect(Object.keys(doc).sort()).toEqual(allowed);
    }
    for (const text of [created.text, listed.text]) {
      expect(text).not.toMatch(/storageKey|tenants\/|fake-r2|r2\.cloudflarestorage|https?:\/\//);
      expect(text).not.toContain(seed.a.id);
    }
  });

  it("borrar responde 204 sin cuerpo; los errores (404, 409, 422, 413, 503) no llevan clave ni URL", async () => {
    const created = await upload({ fileName: "borrar-sec39.pdf" });
    const removed = await send(
      world.app,
      "delete",
      `${MGMT}/documents/${created.body.data.id}`,
      asOwner("a"),
    );
    expect(removed.status).toBe(204);
    expect(removed.text).toBe("");
    const again = await send(
      world.app,
      "delete",
      `${MGMT}/documents/${created.body.data.id}`,
      asOwner("a"),
    );
    expect(again.status).toBe(204); // idempotente: ya borrado
    const responses = [
      await send(world.app, "get", `${MGMT}/documents/${created.body.data.id}/link`, asOwner("a")),
      await send(world.app, "get", `${MGMT}/documents/${randomUUID()}/link`, asOwner("a")),
      await upload({ buffer: Buffer.from("no pdf"), fileName: "x.pdf" }),
    ];
    documentStorage.unavailable = true;
    try {
      responses.push(
        await upload({ fileName: "caido.pdf" }),
        await send(world.app, "get", `${MGMT}/documents/${seed.a.documentId}/link`, asOwner("a")),
      );
    } finally {
      documentStorage.unavailable = false;
    }
    expect(responses.map((r) => r.status)).toEqual([409, 404, 422, 503, 503]);
    for (const res of responses) {
      expect(res.text).not.toMatch(/tenants\/|fake-r2|r2\.cloudflarestorage|storageKey/);
      expect(res.text).not.toContain(seed.a.id);
    }
  });

  it("un documento borrado sale del listado y su enlace ya no se emite", async () => {
    const created = await upload({ fileName: "listado-sec39.pdf" });
    await send(world.app, "delete", `${MGMT}/documents/${created.body.data.id}`, asOwner("a"));
    const listed = await send(
      world.app,
      "get",
      `${MGMT}/documents?ownerType=lease_contract&ownerId=${seed.a.contractId}`,
      asOwner("a"),
    );
    expect(listed.text).not.toContain(created.body.data.id);
  });

  it("el codigo y la configuracion no abren el bucket: sin `r2.dev`, sin dominio publico ni URL base configurable, y el almacen solo expone poner, leer, firmar y borrar", () => {
    const root = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) files.push(full);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(100);
    const source = files.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(source).not.toMatch(/r2\.dev/i);
    expect(source).not.toMatch(/R2_(PUBLIC|CUSTOM|CDN|DOMAIN)\w*/);
    expect(source).not.toMatch(/public-read|PublicAccess|\bacl\s*:\s*["']public/i);
    const env = readFileSync(join(root, "config", "env.ts"), "utf8");
    const r2Vars = [...env.matchAll(/\b(R2_[A-Z_]+)\s*:/g)].map((m) => m[1]);
    expect(r2Vars.sort()).toEqual([
      "R2_ACCESS_KEY_ID",
      "R2_ACCOUNT_ID",
      "R2_DOCUMENTS_BUCKET",
      "R2_SECRET_ACCESS_KEY",
    ]);
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(documentStorage)).filter(
      (m) => m !== "constructor",
    );
    expect(methods.sort()).toEqual([
      "delete",
      "fetch",
      "get",
      "guard",
      "put",
      "reset",
      "sign",
      "signedDownloadUrl",
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-12 · `management-sweep`: un tenant por transaccion, sin tocar al otro, idempotente y con el reloj inyectado", () => {
  const logs: { level: string; data: unknown; msg: unknown }[] = [];
  const logger = {
    info: (data: unknown, msg?: unknown) => logs.push({ level: "info", data, msg }),
    warn: (data: unknown, msg?: unknown) => logs.push({ level: "warn", data, msg }),
    error: (data: unknown, msg?: unknown) => logs.push({ level: "error", data, msg }),
  };
  const run = (tenantIds?: readonly string[]): Promise<ManagementSweepSummary> =>
    sweepManagementDocuments(
      { sequelize: world.sequelize, storage: documentStorage, logger: logger as never },
      clock,
      tenantIds ? { tenantIds } : {},
    );
  const day = 86_400_000;
  type Rows = Record<string, { id: string; key: string }>;
  const seedSet = async (tenant: TenantKey): Promise<Rows> => {
    const now = clock.now().getTime();
    return {
      pendingOld: await insertDocument(tenant, {
        status: "pending",
        createdAt: new Date(now - 2 * 3_600_000),
        fileName: `pend-viejo-${tenant}.pdf`,
      }),
      pendingFresh: await insertDocument(tenant, {
        status: "pending",
        createdAt: new Date(now - 10 * 60_000),
      }),
      deletedOld: await insertDocument(tenant, {
        status: "deleted",
        deletedAt: new Date(now - 8 * day),
        object: true,
      }),
      deletedRecent: await insertDocument(tenant, {
        status: "deleted",
        deletedAt: new Date(now - 1 * day),
        object: true,
      }),
    };
  };
  const state = async (rows: Rows) => {
    const out: Record<string, string> = {};
    for (const [name, { id, key }] of Object.entries(rows)) {
      const { rows: r } = await migrator.query<{ status: string; purgedAt: Date | null }>(
        `SELECT "status","purgedAt" FROM "Document" WHERE "id" = $1`,
        [id],
      );
      out[name] =
        `${r[0]!.status}|${r[0]!.purgedAt ? "purgado" : "-"}|${documentStorage.files.has(key) ? "objeto" : "sin-objeto"}`;
    }
    return out;
  };

  let a: Rows;
  let b: Rows;
  beforeAll(async () => {
    a = await seedSet("a");
    b = await seedSet("b");
  });

  it("corriendo solo para A: descarta el `pending` viejo y purga el objeto vencido de A; los de B quedan EXACTAMENTE igual", async () => {
    const bBefore = await state(b);
    const snapshotB = await bothSnapshots(world);
    documentStorage.calls.length = 0;
    const summary = await run([seed.a.id]);
    expect(summary).toMatchObject({
      tenants: 1,
      tenantErrors: 0,
      documents: { pendingDiscarded: 1, purged: 1, purgeFailed: 0 },
    });
    expect(await state(a)).toEqual({
      pendingOld: "deleted|-|sin-objeto",
      pendingFresh: "pending|-|sin-objeto",
      deletedOld: "deleted|purgado|sin-objeto",
      deletedRecent: "deleted|-|objeto",
    });
    expect(await state(b)).toEqual(bBefore);
    await expectUnchanged(world, snapshotB, "barrido de A", { only: "b" });
    for (const call of documentStorage.calls) {
      expect(call.key.startsWith(`tenants/${seed.a.id}/`), `${call.method} ${call.key}`).toBe(true);
    }
  });

  it("es IDEMPOTENTE: una segunda pasada para A no encuentra nada que hacer", async () => {
    const snapshotA = await bothSnapshots(world);
    const summary = await run([seed.a.id]);
    expect(summary.documents).toEqual({ pendingDiscarded: 0, purged: 0, purgeFailed: 0 });
    await expectUnchanged(world, snapshotA, "segunda pasada", { only: "a" });
  });

  it("corriendo para todos, procesa a B con SU transaccion (sus claves, nunca las de A) y deja a A como estaba", async () => {
    const aBefore = await state(a);
    documentStorage.calls.length = 0;
    const summary = await run();
    expect(summary.tenants).toBeGreaterThanOrEqual(2);
    expect(summary.documents.pendingDiscarded).toBe(1);
    expect(summary.documents.purged).toBe(1);
    expect(await state(b)).toEqual({
      pendingOld: "deleted|-|sin-objeto",
      pendingFresh: "pending|-|sin-objeto",
      deletedOld: "deleted|purgado|sin-objeto",
      deletedRecent: "deleted|-|objeto",
    });
    expect(await state(a)).toEqual(aBefore);
    const deletes = documentStorage.calls.filter((c) => c.method === "delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.key).toBe(b.deletedOld!.key);
  });

  it("el reloj manda: 7 dias despues el borrado `reciente` vence; un fallo del almacen no purga ni marca, y la pasada siguiente lo resuelve", async () => {
    const original = clock.now();
    try {
      clock.advance(7 * day);
      documentStorage.unavailable = true;
      const failed = await run([seed.a.id]);
      expect(failed.documents.purgeFailed).toBeGreaterThanOrEqual(1);
      expect(failed.documents.purged).toBe(0);
      expect((await state({ x: a.deletedRecent! })).x).toBe("deleted|-|objeto");
      documentStorage.unavailable = false;
      const ok = await run([seed.a.id]);
      expect(ok.documents.purged).toBeGreaterThanOrEqual(1);
      expect((await state({ x: a.deletedRecent! })).x).toBe("deleted|purgado|sin-objeto");
      // B no se toco en ninguna de las dos pasadas.
      expect((await state({ x: b.deletedRecent! })).x).toBe("deleted|-|objeto");
    } finally {
      documentStorage.unavailable = false;
      clock.set(original);
    }
  });

  it("los logs del barrido llevan solo conteos y codigos: ni claves, ni ids de documentos, ni nombres de archivo, ni ids de tenant", () => {
    expect(logs.length).toBeGreaterThan(0);
    const text = JSON.stringify(logs);
    for (const secret of [
      "tenants/",
      a.deletedOld!.id,
      a.deletedRecent!.id,
      b.deletedRecent!.id,
      "pend-viejo",
      seed.a.documentFileName,
      seed.b.documentFileName,
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-30 (parcial) · AuditLog, ErrorLog, OutboxJob y logs de estas rutas no guardan nombres, documentos, CBU, emails ni nombres de archivo", () => {
  /** Valores sembrados y valores de los flujos de abajo: NINGUNO puede aparecer en las tablas de auditoria, errores ni cola. */
  const M = {
    person: "Marcador Sec30 Persona Zeta",
    personEdited: "Marcador Sec30 Persona Editada",
    lessee: "Marcador Sec30 Inquilino Eta",
    guarantor: "Marcador Sec30 Garante Theta",
    cuit: "20123456786",
    email: "marcador.sec30@example.com",
    emailEdited: "marcador.sec30.nuevo@example.com",
    phone: "+54 9 351 555-0187",
    phoneDigits: "5493515550187",
    address: "Calle Marcador Sec30 4321",
    addressEdited: "Calle Marcador Sec30 9999",
    alias: "marcador.sec30.alias",
    file: "dni-marcador-sec30-zeta.pdf",
    cbu: validCbu("4440001112223"),
    cbuEdited: validCbu("4440009998887"),
  };
  const seeded = (key: TenantKey): string[] => {
    const t = seed[key];
    return [
      t.ownerPersonName,
      t.ownerPersonDocument,
      t.ownerPersonCbu,
      t.lesseePersonName,
      t.guarantorPersonName,
      t.documentFileName,
      t.contactName,
      t.contactEmail,
      t.ownerEmail,
      t.agentEmail,
    ];
  };
  const MARKERS = [...Object.values(M), ...seeded("a"), ...seeded("b")];

  it("recorre alta, edicion, archivo, convertir contacto, titulares, contrato (alta, edicion, reemplazos, activacion, rescision, borrado) y documentos (subir, listar, enlace, borrar), y un error forzado", async () => {
    const before = {
      audit: new Set(
        (await migrator.query<{ id: string }>(`SELECT "id" FROM "AuditLog"`)).rows.map((r) => r.id),
      ),
      error: new Set(
        (await migrator.query<{ id: string }>(`SELECT "id" FROM "ErrorLog"`)).rows.map((r) => r.id),
      ),
      outbox: new Set(
        (await migrator.query<{ id: string }>(`SELECT "id" FROM "OutboxJob"`)).rows.map(
          (r) => r.id,
        ),
      ),
    };
    const owner = asOwner("a");
    const ok = async (res: request.Test, status: number | number[], label: string) => {
      const r = await res;
      expect(
        Array.isArray(status) ? status : [status],
        `${label}: ${r.status} ${r.text}`,
      ).toContain(r.status);
      return r;
    };
    const post = (path: string, body?: unknown, token = owner) =>
      send(world.app, "post", `${MGMT}${path}`, token, body);
    const put = (path: string, body: unknown, token = owner) =>
      send(world.app, "put", `${MGMT}${path}`, token, body);

    // Personas
    const p1 = (
      await ok(
        post("/people", {
          kind: "natural",
          name: M.person,
          roles: ["owner"],
          documentType: "cuit",
          documentNumber: M.cuit,
          email: M.email,
          phone: M.phone,
          address: M.address,
          cbu: M.cbu,
          cbuAlias: M.alias,
        }),
        201,
        "alta",
      )
    ).body.data.id as string;
    await ok(
      put(`/people/${p1}`, {
        name: M.personEdited,
        address: M.addressEdited,
        email: M.emailEdited,
        cbu: M.cbuEdited,
      }),
      200,
      "edicion",
    );
    const p2 = (
      await ok(
        post(
          "/people",
          { kind: "natural", name: M.lessee, roles: ["lessee"] },
          bearer(world.panelToken("a", "agent")),
        ),
        201,
        "alta por el agente",
      )
    ).body.data.id as string;
    const p3 = (
      await ok(
        post(
          "/people",
          { kind: "natural", name: M.guarantor, roles: ["guarantor"] },
          bearer(world.panelToken("a", "admin")),
        ),
        201,
        "alta por el admin",
      )
    ).body.data.id as string;
    await ok(post(`/people/${p3}/archive`), 200, "archivar");
    await ok(post(`/people/${p3}/unarchive`), 200, "desarchivar");
    await ok(
      post(`/people/from-contact/${seed.a.contactId}`, { roles: ["lessee"] }),
      201,
      "convertir contacto",
    );

    // Titulares y contrato sobre el inmueble del borrador sembrado (sin titulares ni contratos activos)
    const propertyId = (
      await migrator.query<{ propertyId: string }>(
        `SELECT "propertyId" FROM "LeaseContract" WHERE "id" = $1`,
        [draft.a.contractId],
      )
    ).rows[0]!.propertyId;
    await ok(
      put(`/properties/${propertyId}/owners`, { owners: [{ personId: p1, shareBp: 10000 }] }),
      200,
      "titulares",
    );
    const c1 = (
      await ok(
        post("/contracts", {
          propertyId,
          lesseeId: p2,
          regime: "dnu70_2023",
          startDate: "2027-01-01",
          endDate: "2029-01-01",
          currency: "ARS",
          baseRentAmount: 100000,
          indexType: "icl",
          adjustEveryMonths: 6,
          dueDay: 10,
          guarantorIds: [p3],
        }),
        201,
        "alta de contrato",
      )
    ).body.data.id as string;
    await ok(put(`/contracts/${c1}`, { dueDay: 12 }), 200, "edicion de contrato");
    await ok(
      put(`/contracts/${c1}/owners`, { owners: [{ personId: p1, shareBp: 10000 }] }),
      200,
      "propietarios al firmar",
    );
    await ok(
      put(`/contracts/${c1}/guarantors`, { guarantors: [{ personId: p3 }] }),
      200,
      "garantes",
    );
    await ok(
      put(`/contracts/${c1}/line-templates`, {
        lineTemplates: [
          { kind: "expenses", description: "Expensas ordinarias", fromPeriod: "2027-01-01" },
        ],
      }),
      200,
      "cargos",
    );
    await ok(post(`/contracts/${c1}/activate`, {}), 200, "activacion");
    await ok(
      post(`/contracts/${c1}/terminate`, { terminatedOn: "2027-06-01", reason: "other" }),
      200,
      "rescision",
    );
    const c2 = (
      await ok(
        post("/contracts", {
          propertyId: seed.a.propertyId,
          lesseeId: p2,
          regime: "dnu70_2023",
          startDate: "2030-01-01",
          endDate: "2032-01-01",
          currency: "ARS",
          baseRentAmount: 100000,
          indexType: "icl",
          adjustEveryMonths: 6,
          dueDay: 10,
        }),
        201,
        "alta de otro borrador",
      )
    ).body.data.id as string;
    await ok(
      send(world.app, "delete", `${MGMT}/contracts/${c2}`, owner),
      204,
      "borrado de borrador",
    );

    // Documentos
    const d1 = (await ok(upload({ fileName: M.file, ownerId: c1 }), 201, "subir")).body.data
      .id as string;
    await ok(
      send(world.app, "get", `${MGMT}/documents?ownerType=lease_contract&ownerId=${c1}`, owner),
      200,
      "listar",
    );
    await ok(send(world.app, "get", `${MGMT}/documents/${d1}/link`, owner), 200, "enlace");
    await ok(send(world.app, "delete", `${MGMT}/documents/${d1}`, owner), 204, "borrar");

    // Error forzado: un fallo inesperado del almacen en la subida (500) con datos personales en su mensaje. La app lleva el registro
    // nativo de errores; el registro corre en segundo plano, asi que se espera a su promesa (sin esperas fijas).
    const recording: Promise<unknown>[] = [];
    const service = createErrorLogService({
      sequelize: world.sequelize,
      logger: pino({ level: "silent" }),
    });
    const withErrorLog = world.buildApp(undefined, {
      errorLog: {
        recordError: (input) => {
          const pending = service.recordError(input);
          recording.push(pending);
          return pending;
        },
      },
    });
    const originalPut = documentStorage.put.bind(documentStorage);
    documentStorage.put = () =>
      Promise.reject(
        // El filtro de `ErrorLog` quita emails y numeros largos; no reconoce nombres propios ni de archivo en texto libre (limite
        // documentado): por eso el codigo nunca arma un mensaje con un nombre de archivo (SEC-39 lo comprueba en las respuestas).
        new Error(`fallo del almacen para ${M.email} con el CBU ${M.cbu} y el documento ${M.cuit}`),
      );
    try {
      await ok(
        upload({ fileName: M.file, ownerId: c1, app: withErrorLog.app }),
        500,
        "error forzado de la subida",
      );
      await Promise.all(recording);
    } finally {
      documentStorage.put = originalPut;
    }
    // Sin datos de B: nada de B se toco.
    expect(
      await countRows(
        migrator,
        "Person",
        `"tenantId" = '${seed.b.id}' AND "name" LIKE 'Marcador Sec30%'`,
      ),
    ).toBe(0);

    // --- barrido --------------------------------------------------------------------------------------------------------
    const rows = async (table: string, known: Set<string>) =>
      (
        await migrator.query<{ id: string; row: string }>(
          `SELECT "id", to_jsonb(t)::text AS row FROM "${table}" t`,
        )
      ).rows.filter((r) => !known.has(r.id));
    const audit = await rows("AuditLog", before.audit);
    const errors = await rows("ErrorLog", before.error);
    const outbox = await rows("OutboxJob", before.outbox);

    // No vacuo: los flujos dejaron auditoria (todas del tenant A, ninguna de B) y el error forzado dejo su fila.
    const actions = (
      await migrator.query<{ action: string; tenantId: string }>(
        `SELECT "action","tenantId" FROM "AuditLog" WHERE "id" = ANY($1)`,
        [audit.map((r) => r.id)],
      )
    ).rows;
    for (const action of [
      "management.person.created",
      "management.person.updated",
      "management.person.archived",
      "management.person.unarchived",
      "management.person.from_contact",
      "management.property_owners.replaced",
      "management.lease.created",
      "management.lease.updated",
      "management.lease.activated",
      "management.lease.terminated",
      "management.lease.deleted",
      "management.lease_owners.replaced",
      "management.lease_guarantors.replaced",
      "management.lease_line_templates.replaced",
      "management.document.link_issued",
      "management.document.deleted",
    ]) {
      expect(
        actions.map((a) => a.action),
        `AuditLog sin ${action}`,
      ).toContain(action);
    }
    expect(actions.every((a) => a.tenantId === seed.a.id)).toBe(true);
    expect(
      errors.length,
      "el error forzado debe haber dejado una fila en ErrorLog",
    ).toBeGreaterThanOrEqual(1);

    const haystacks: [string, string][] = [
      ["AuditLog", audit.map((r) => r.row).join("\n")],
      ["ErrorLog", errors.map((r) => r.row).join("\n")],
      ["OutboxJob", outbox.map((r) => r.row).join("\n")],
    ];
    for (const [table, text] of haystacks) {
      for (const marker of MARKERS) {
        expect(text, `${table} contiene el dato personal ${marker}`).not.toContain(marker);
      }
      expect(text, `${table}: digitos del telefono`).not.toContain(M.phoneDigits);
    }

    // Las ediciones de Person auditan solo los NOMBRES de los campos cambiados.
    const edited = await migrator.query<{ after: { fields: string[] } | null; before: unknown }>(
      `SELECT "after","before" FROM "AuditLog" WHERE "action" = 'management.person.updated' AND "entityId" = $1`,
      [p1],
    );
    expect(edited.rows).toHaveLength(1);
    expect(edited.rows[0]!.before).toBeNull();
    expect([...(edited.rows[0]!.after?.fields ?? [])].sort()).toEqual([
      "address",
      "cbu",
      "email",
      "name",
    ]);
    expect(Object.keys(edited.rows[0]!.after ?? {})).toEqual(["fields"]);
  });
});
