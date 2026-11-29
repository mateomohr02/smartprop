import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  DocumentDtoSchema,
  DocumentListDtoSchema,
  DOCUMENT_DELETED_RETENTION_DAYS,
  DOCUMENT_LINK_TTL_SECONDS,
  DOCUMENT_PENDING_MAX_AGE_MINUTES,
  MAX_DOCUMENT_BYTES,
  SignedLinkDtoSchema,
  documentStorageKey,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DocumentStorageError,
  FakeDocumentStorage,
  type DocumentStorage,
} from "../../src/integrations/document-storage/index.js";
import {
  findUngatedManagementRoutes,
  listManagementRoutes,
  MANAGEMENT_BASE_PATH,
} from "../../src/modules/management/index.js";
import {
  DOCUMENT_LINKS_PER_USER_PER_HOUR,
  DOCUMENT_UPLOADS_PER_USER_PER_HOUR,
  DEFAULT_UPLOADS_PER_USER,
  genericDownloadName,
} from "../../src/modules/documents/index.js";
import { runManagementSweep } from "../../src/worker/jobs/management-sweep.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";

/**
 * Documentos privados de la gestion (GM2-06, D47.3; L14-09..11; SEC-24, SEC-25, SEC-26, SEC-39). Postgres real con RLS y dos
 * tenants, el almacen FALSO (`FakeDocumentStorage`, con el reloj del arnes) y el barrido `management-sweep`. Cubre: el tipo por los
 * primeros bytes (no por extension ni `Content-Type`), el tope de 10 MB, la subida en tres pasos (`pending` -> objeto ->
 * `available`) y su recuperacion ante la caida del almacen, el enlace firmado de 5 minutos (vencimiento a los 300 s, firma
 * alterada, clave de otro tenant), el `AuditLog` sin datos personales, los roles, el aislamiento y el barrido (idempotente, un
 * tenant por transaccion).
 */

const PDF = Buffer.concat([
  Buffer.from("%PDF-1.7\n"),
  Buffer.from("contenido de prueba del contrato\n"),
]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("imagen de prueba"),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("jpeg de prueba")]);
// Ejecutable de Windows (`MZ`): lo que un atacante disfrazaria de PDF.
const EXE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64, 0x90)]);

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

describe("gestion · documentos (GM2-06)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let storage: FakeDocumentStorage;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let registry: ReturnType<AuthHarness["build"]>["registry"];
  let contractA: string;
  let contractB: string;
  let personA: string;

  const DOCS = `${MANAGEMENT_BASE_PATH}/documents`;

  beforeAll(async () => {
    // Pool holgado: el tope de subidas simultaneas por proceso depende de su tamano (ver `DocumentsServiceDeps.uploadConcurrency`).
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
    // La siembra comun deja un documento por tenant (fixtures de GM2-02): esta suite parte sin documentos.
    await h.migrator.query(`DELETE FROM "Document"`);
    contractA = await seedDraftContract(h.migrator, h.seed.a.id);
    contractB = await seedDraftContract(h.migrator, h.seed.b.id);
    personA = await seedPerson(h.migrator, h.seed.a.id);
    storage = new FakeDocumentStorage(h.clock);
    ({ app, registry } = h.build({}, undefined, { documents: { storage } }));
  });

  type UserKey = Parameters<InventoryWorld["as"]>[0];
  interface FileSpec {
    data: Buffer;
    name: string;
    type?: string;
  }
  const upload = (
    user: UserKey,
    fields: Record<string, string>,
    file?: FileSpec,
    target: ReturnType<AuthHarness["build"]>["app"] = app,
  ): request.Test => {
    let call = request(target).post(DOCS).set(w.as(user));
    for (const [name, value] of Object.entries(fields)) call = call.field(name, value);
    if (file)
      call = call.attach("file", file.data, {
        filename: file.name,
        contentType: file.type ?? "application/octet-stream",
      });
    return call;
  };
  const contractFields = (ownerId: string = contractA, kind = "contract") => ({
    kind,
    ownerType: "lease_contract",
    ownerId,
  });
  const documents = async (tenant: "a" | "b" = "a") =>
    (
      await h.migrator.query(
        `SELECT * FROM "Document" WHERE "tenantId" = $1 ORDER BY "createdAt"`,
        [h.seed[tenant].id],
      )
    ).rows as Array<Record<string, unknown>>;
  const uploadOk = async (
    file: FileSpec = { data: PDF, name: "contrato.pdf" },
    user: UserKey = "ownerA",
  ) => {
    const res = await upload(user, contractFields(), file).expect(201);
    return DocumentDtoSchema.parse(res.body.data);
  };

  /** Siembra un documento como `migrator` (los estados y fechas que la API no deja armar). */
  async function seedDocument(
    tenant: "a" | "b",
    opts: {
      status: "pending" | "available" | "deleted";
      createdAt?: Date;
      deletedAt?: Date;
      purgedAt?: Date;
      withObject?: boolean;
    },
  ): Promise<{ id: string; key: string }> {
    const tenantId = h.seed[tenant].id;
    const id = randomUUID();
    const key = documentStorageKey(tenantId, id);
    const ownerId = tenant === "a" ? contractA : contractB;
    await h.migrator.query(
      `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256",
                               "status","uploadedBy","deletedAt","purgedAt","createdAt","updatedAt")
       VALUES ($1,$2,'contract','lease_contract',$3,'seed.pdf','application/pdf',$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
      [
        id,
        tenantId,
        ownerId,
        PDF.length,
        key,
        opts.status === "pending" ? null : sha256(PDF),
        opts.status,
        tenant === "a" ? w.userId.ownerA : w.userId.ownerB,
        opts.deletedAt ?? null,
        opts.purgedAt ?? null,
        opts.createdAt ?? h.clock.now(),
      ],
    );
    if (opts.withObject) {
      await storage.put(tenantId, { key, body: PDF, contentType: "application/pdf" });
    }
    return { id, key };
  }
  const docRow = async (id: string) =>
    (await h.migrator.query(`SELECT * FROM "Document" WHERE "id" = $1`, [id])).rows[0] as
      Record<string, unknown> | undefined;

  describe("registro de rutas", () => {
    it("las cuatro rutas pasan por requireFeature('management') y la suscripcion; el agente en tres (borrar es de owner y admin)", () => {
      expect(findUngatedManagementRoutes(registry)).toEqual([]);
      const mine = listManagementRoutes(registry)
        .filter((r) => r.path.startsWith(DOCS))
        .map((r) => `${r.method.toUpperCase()} ${r.path}`);
      expect([...mine].sort()).toEqual(
        [`GET ${DOCS}`, `DELETE ${DOCS}/:id`, `GET ${DOCS}/:id/link`, `POST ${DOCS}`].sort(),
      );
      for (const route of listManagementRoutes(registry).filter((r) => r.path.startsWith(DOCS))) {
        expect(route.roles).toEqual(
          route.method === "delete" ? ["owner", "admin"] : ["owner", "admin", "agent"],
        );
        expect(route.feature).toBe("management");
        expect(route.subscription).toBe("required");
      }
    });
  });

  describe("sin sesion, sin feature y por rol", () => {
    it("sin sesion 401; sin la feature 403 FEATURE_NOT_AVAILABLE y no guarda nada", async () => {
      await request(app).post(DOCS).expect(401);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      const res = await upload("ownerA", contractFields(), { data: PDF, name: "a.pdf" }).expect(
        403,
      );
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      expect(await documents()).toEqual([]);
      expect(storage.files.size).toBe(0);
    });

    it("el agente no borra: DELETE es 403 y el documento sigue; owner y admin suben", async () => {
      const doc = await uploadOk();
      const res = await request(app).delete(`${DOCS}/${doc.id}`).set(w.as("agentA")).expect(403);
      expect(res.body.code).toBe("FORBIDDEN");
      expect((await documents())[0]!.status).toBe("available");
      await uploadOk({ data: PNG, name: "dni.png" }, "adminA");
      expect(await documents()).toHaveLength(2);
    });
  });

  describe("el agente (arquitectura «Documentos» y «Permisos por rol»)", () => {
    const list = (user: UserKey, ownerType: string, ownerId: string) =>
      request(app).get(DOCS).query({ ownerType, ownerId }).set(w.as(user));
    const forbidden = (res: { status: number; body: { code?: string } }): void => {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("FORBIDDEN");
    };

    it("sube un documento `contract` de un contrato: 201, con su fila y el objeto", async () => {
      const res = await upload("agentA", contractFields(), { data: PDF, name: "a.pdf" }).expect(
        201,
      );
      const dto = DocumentDtoSchema.parse(res.body.data);
      expect(dto.kind).toBe("contract");
      const rows = await documents();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.uploadedBy).toBe(h.seed.a.agentId);
      expect(storage.files.size).toBe(1);
    });

    it("no sube de identidad ni de otro tipo, ni a un dueño que no es un contrato: 403 y nada se guarda", async () => {
      const denied = [
        upload("agentA", contractFields(contractA, "identity"), { data: PDF, name: "dni.pdf" }),
        upload("agentA", contractFields(contractA, "other"), { data: PDF, name: "x.pdf" }),
        upload(
          "agentA",
          { kind: "identity", ownerType: "person", ownerId: personA },
          { data: PDF, name: "dni.pdf" },
        ),
        upload(
          "agentA",
          { kind: "contract", ownerType: "person", ownerId: personA },
          { data: PDF, name: "x.pdf" },
        ),
      ];
      for (const call of denied) forbidden(await call);
      expect(await documents()).toEqual([]);
      expect(storage.files.size).toBe(0);
    });

    it("el contrato de otro tenant sigue siendo 404 (no 403) para el agente", async () => {
      await upload("agentA", contractFields(contractB), { data: PDF, name: "a.pdf" }).expect(404);
      expect(await documents("b")).toEqual([]);
    });

    it("lista los documentos del contrato sin los de identidad; otro `ownerType` es 403", async () => {
      const contractDoc = await uploadOk();
      const identityDoc = await upload("ownerA", contractFields(contractA, "identity"), {
        data: PNG,
        name: "dni.png",
      }).expect(201);
      const personDoc = await upload(
        "ownerA",
        { kind: "identity", ownerType: "person", ownerId: personA },
        { data: PDF, name: "dni-persona.pdf" },
      ).expect(201);

      const asAgent = DocumentListDtoSchema.parse(
        (await list("agentA", "lease_contract", contractA).expect(200)).body.data,
      );
      expect(asAgent.map((d) => d.id)).toEqual([contractDoc.id]);
      expect(JSON.stringify(asAgent)).not.toContain(identityDoc.body.data.id);

      const asOwner = DocumentListDtoSchema.parse(
        (await list("ownerA", "lease_contract", contractA).expect(200)).body.data,
      );
      expect(asOwner.map((d) => d.id).sort()).toEqual(
        [contractDoc.id, identityDoc.body.data.id].sort(),
      );

      forbidden(await list("agentA", "person", personA));
      expect(personDoc.body.data.id).toBeTruthy();
      await list("agentA", "lease_contract", contractB).expect(404);
    });

    it("pide el enlace de un documento de contrato (con su AuditLog); el de identidad o de otro dueño, 403", async () => {
      const contractDoc = await uploadOk();
      const identityDoc = (
        await upload("ownerA", contractFields(contractA, "identity"), {
          data: PNG,
          name: "dni.png",
        }).expect(201)
      ).body.data.id as string;
      const personDoc = (
        await upload(
          "ownerA",
          { kind: "contract", ownerType: "person", ownerId: personA },
          { data: PDF, name: "p.pdf" },
        ).expect(201)
      ).body.data.id as string;

      const ok = await request(app)
        .get(`${DOCS}/${contractDoc.id}/link`)
        .set(w.as("agentA"))
        .expect(200);
      expect(SignedLinkDtoSchema.parse(ok.body.data).url).toContain("http");
      const audits = await h.migrator.query(
        `SELECT "userId","entityId" FROM "AuditLog" WHERE "action" = 'management.document.link_issued'`,
      );
      expect(audits.rows).toEqual([{ userId: h.seed.a.agentId, entityId: contractDoc.id }]);

      for (const id of [identityDoc, personDoc]) {
        forbidden(await request(app).get(`${DOCS}/${id}/link`).set(w.as("agentA")));
      }
      expect(
        (
          await h.migrator.query(
            `SELECT 1 FROM "AuditLog" WHERE "action" = 'management.document.link_issued'`,
          )
        ).rowCount,
      ).toBe(1);
      // Owner y admin si piden el de identidad.
      await request(app).get(`${DOCS}/${identityDoc}/link`).set(w.as("adminA")).expect(200);
    });

    it("un documento de otro tenant da 404 al pedir el enlace, no 403", async () => {
      const other = randomUUID();
      await request(app).get(`${DOCS}/${other}/link`).set(w.as("agentA")).expect(404);
    });
  });

  describe("subida (L14-11)", () => {
    it("guarda el objeto, verifica y deja el documento `available`; la respuesta cumple el contrato y no filtra la clave", async () => {
      const res = await upload("ownerA", contractFields(), {
        data: PDF,
        name: "Contrato López.pdf",
        type: "application/pdf",
      }).expect(201);
      const dto = DocumentDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        kind: "contract",
        ownerType: "lease_contract",
        ownerId: contractA,
        fileName: "Contrato López.pdf",
        mimeType: "application/pdf",
        sizeBytes: PDF.length,
        status: "available",
        uploadedBy: w.userId.ownerA,
      });
      const [row] = await documents();
      expect(row).toMatchObject({
        id: dto.id,
        status: "available",
        sha256: sha256(PDF),
        storageKey: `tenants/${h.seed.a.id}/documents/${dto.id}`,
        uploadedBy: w.userId.ownerA,
      });
      expect(
        storage.files.get(`tenants/${h.seed.a.id}/documents/${dto.id}`)?.body.equals(PDF),
      ).toBe(true);
      // SEC-39: ninguna clave de objeto, ni el id del tenant, ni la URL base del almacen.
      const text = JSON.stringify(res.body);
      expect(text).not.toContain("tenants/");
      expect(text).not.toContain("storageKey");
      expect(text).not.toContain(h.seed.a.id);
      expect(text).not.toContain("fake-r2");
    });

    it("sube documentos de una persona y de un inmueble", async () => {
      const property = (
        await h.migrator.query<{ id: string }>(
          `SELECT "id" FROM "Property" WHERE "tenantId" = $1 LIMIT 1`,
          [h.seed.a.id],
        )
      ).rows[0]!.id;
      await upload(
        "ownerA",
        { kind: "identity", ownerType: "person", ownerId: personA },
        { data: JPEG, name: "dni.jpg" },
      ).expect(201);
      await upload(
        "ownerA",
        { kind: "other", ownerType: "property", ownerId: property },
        { data: PDF, name: "plano.pdf" },
      ).expect(201);
      expect((await documents()).map((d) => d.ownerType).sort()).toEqual(["person", "property"]);
    });

    it("sanea el nombre: sin barras, sin `..` ni marcas que reordenan el texto", async () => {
      // U+202E (marca de derecha a izquierda) escrita por codigo: el archivo fuente no lleva caracteres ocultos.
      const rtl = String.fromCharCode(0x202e);
      const dto = await uploadOk({ data: PDF, name: `..\\..\\etc/pass..wd${rtl}.pdf` });
      expect(dto.fileName).not.toMatch(/[\\/]/);
      expect(dto.fileName).not.toContain(rtl);
      expect(dto.fileName).not.toContain("..");
      const [row] = await documents();
      expect(row?.fileName).toBe(dto.fileName);
    });

    it("el tipo sale de los primeros bytes: un PDF disfrazado de PNG se guarda como PDF y un PNG llamado .pdf, como PNG", async () => {
      const pdf = await uploadOk({ data: PDF, name: "foto.png", type: "image/png" });
      expect(pdf.mimeType).toBe("application/pdf");
      const png = await uploadOk({ data: PNG, name: "contrato.pdf", type: "application/pdf" });
      expect(png.mimeType).toBe("image/png");
      const jpeg = await uploadOk({ data: JPEG, name: "sin-extension" });
      expect(jpeg.mimeType).toBe("image/jpeg");
      expect(storage.files.get(documentStorageKey(h.seed.a.id, pdf.id))?.contentType).toBe(
        "application/pdf",
      );
    });

    it("rechaza lo que por sus bytes no es PDF, JPEG ni PNG (422), aunque diga serlo, y no deja fila ni objeto", async () => {
      const bad: FileSpec[] = [
        { data: EXE, name: "contrato.pdf", type: "application/pdf" },
        {
          data: Buffer.from("<html><script>alert(1)</script></html>"),
          name: "foto.png",
          type: "image/png",
        },
        { data: Buffer.from("GIF89a....."), name: "animado.jpg", type: "image/jpeg" },
        { data: Buffer.from("%PD"), name: "corto.pdf", type: "application/pdf" },
        { data: Buffer.alloc(0), name: "vacio.pdf", type: "application/pdf" },
      ];
      for (const file of bad) {
        const res = await upload("ownerA", contractFields(), file).expect(422);
        expect(res.body.code, file.name).toBe("DOCUMENT_TYPE_NOT_ALLOWED");
      }
      expect(await documents()).toEqual([]);
      expect(storage.calls).toEqual([]);
    });

    it("acepta exactamente el maximo (10 MB) y rechaza un byte de mas con 413 sin guardar nada", async () => {
      const exact = Buffer.concat([
        Buffer.from("%PDF-"),
        Buffer.alloc(MAX_DOCUMENT_BYTES - 5, 0x20),
      ]);
      const ok = await uploadOk({ data: exact, name: "justo.pdf" });
      expect(ok.sizeBytes).toBe(MAX_DOCUMENT_BYTES);
      await h.migrator.query(`DELETE FROM "Document"`);
      storage.reset();

      const over = Buffer.concat([
        Buffer.from("%PDF-"),
        Buffer.alloc(MAX_DOCUMENT_BYTES - 4, 0x20),
      ]);
      const res = await upload("ownerA", contractFields(), {
        data: over,
        name: "grande.pdf",
      }).expect(413);
      expect(res.body.code).toBe("DOCUMENT_TOO_LARGE");
      expect(await documents()).toEqual([]);
      expect(storage.calls).toEqual([]);
    }, 60_000);

    it("exige el archivo y los tres campos validos (422), y rechaza campos de mas como una `storageKey` del cliente", async () => {
      const file = { data: PDF, name: "a.pdf" };
      const cases: Array<[string, Record<string, string>, FileSpec | undefined]> = [
        ["sin archivo", contractFields(), undefined],
        ["kind invalido", { ...contractFields(), kind: "foto" }, file],
        ["ownerType invalido", { ...contractFields(), ownerType: "tenant" }, file],
        ["ownerId no uuid", { ...contractFields(), ownerId: "12345" }, file],
        ["sin ownerId", { kind: "contract", ownerType: "lease_contract" }, file],
        [
          "storageKey del cliente",
          { ...contractFields(), storageKey: `tenants/${h.seed.b.id}/documents/${randomUUID()}` },
          file,
        ],
      ];
      for (const [name, fields, spec] of cases) {
        const res = await upload("ownerA", fields, spec).expect(422);
        expect(res.body.code, name).toBe("VALIDATION_ERROR");
      }
      // Un cuerpo que no es multipart tampoco entra.
      const json = await request(app)
        .post(DOCS)
        .set(w.as("ownerA"))
        .send(contractFields())
        .expect(422);
      expect(json.body.code).toBe("VALIDATION_ERROR");
      expect(await documents()).toEqual([]);
      expect(storage.calls).toEqual([]);
    });
  });

  describe("recibos (GM4-12b)", () => {
    it("no se suben: ownerType `receipt` o kind `receipt` dan 422 VALIDATION_ERROR, tambien para owner, y no dejan fila ni objeto", async () => {
      const file = { data: PDF, name: "a.pdf" };
      const cases: Array<Record<string, string>> = [
        { kind: "contract", ownerType: "receipt", ownerId: randomUUID() },
        { kind: "receipt", ownerType: "lease_contract", ownerId: contractA },
        { kind: "receipt", ownerType: "receipt", ownerId: randomUUID() },
      ];
      for (const fields of cases) {
        const res = await upload("ownerA", fields, file).expect(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
      expect(await documents("a")).toEqual([]);
      expect(storage.calls).toEqual([]);
    });
  });

  describe("aislamiento de la subida y del listado (SEC-25)", () => {
    it("un dueño de otro tenant, inexistente o de un tipo sin modulo todavia responde 404 y no deja nada", async () => {
      const file = { data: PDF, name: "a.pdf" };
      const ownerOfB = [
        { kind: "contract", ownerType: "lease_contract", ownerId: contractB },
        {
          kind: "identity",
          ownerType: "person",
          ownerId: await seedPerson(h.migrator, h.seed.b.id),
        },
        { kind: "contract", ownerType: "lease_contract", ownerId: randomUUID() },
        { kind: "invoice", ownerType: "expense", ownerId: randomUUID() },
      ];
      for (const fields of ownerOfB) {
        const res = await upload("ownerA", fields, file).expect(404);
        expect(res.body.code).toBe("NOT_FOUND");
      }
      expect(await documents("a")).toEqual([]);
      expect(await documents("b")).toEqual([]);
      expect(storage.calls).toEqual([]);
    });

    it("el listado devuelve solo los `available` del dueño pedido y 404 si el dueño es de otro tenant", async () => {
      const mine = await uploadOk({ data: PDF, name: "mio.pdf" });
      const other = await upload(
        "ownerA",
        { kind: "identity", ownerType: "person", ownerId: personA },
        { data: PNG, name: "dni.png" },
      ).expect(201);
      await seedDocument("a", { status: "pending" });
      const gone = await seedDocument("a", { status: "deleted", deletedAt: h.clock.now() });
      await seedDocument("b", { status: "available" });

      const res = await request(app)
        .get(DOCS)
        .query({ ownerType: "lease_contract", ownerId: contractA })
        .set(w.as("adminA"))
        .expect(200);
      const list = DocumentListDtoSchema.parse(res.body.data);
      expect(list.map((d) => d.id)).toEqual([mine.id]);
      expect(list.map((d) => d.id)).not.toContain(gone.id);
      expect(JSON.stringify(res.body)).not.toContain("tenants/");
      const people = await request(app)
        .get(DOCS)
        .query({ ownerType: "person", ownerId: personA })
        .set(w.as("ownerA"))
        .expect(200);
      expect(people.body.data.map((d: { id: string }) => d.id)).toEqual([other.body.data.id]);

      const foreign = await request(app)
        .get(DOCS)
        .query({ ownerType: "lease_contract", ownerId: contractB })
        .set(w.as("ownerA"))
        .expect(404);
      expect(foreign.body.code).toBe("NOT_FOUND");
      await request(app).get(DOCS).set(w.as("ownerA")).expect(422);
      await request(app)
        .get(DOCS)
        .query({ ownerType: "lease_contract" })
        .set(w.as("ownerA"))
        .expect(422);
    });
  });

  describe("caida o ausencia del almacen", () => {
    it("si el almacen cae, responde 503 SERVICE_UNAVAILABLE y el documento queda `pending` (no listado ni descargable)", async () => {
      storage.unavailable = true;
      const res = await upload("ownerA", contractFields(), { data: PDF, name: "a.pdf" }).expect(
        503,
      );
      expect(res.body.message).toBe("Servicio no disponible");
      const rows = await documents();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "pending", sha256: sha256(PDF) });
      expect(storage.files.size).toBe(0);
      storage.unavailable = false;

      const list = await request(app)
        .get(DOCS)
        .query({ ownerType: "lease_contract", ownerId: contractA })
        .set(w.as("ownerA"))
        .expect(200);
      expect(list.body.data).toEqual([]);
      const link = await request(app)
        .get(`${DOCS}/${rows[0]!.id as string}/link`)
        .set(w.as("ownerA"))
        .expect(409);
      expect(link.body.code).toBe("DOCUMENT_NOT_AVAILABLE");
    });

    it("sin almacen configurado: subir y pedir el enlace responden 503 STORAGE_NOT_CONFIGURED; borrar no necesita el almacen", async () => {
      const bare = h.build().app;
      const res = await upload(
        "ownerA",
        contractFields(),
        { data: PDF, name: "a.pdf" },
        bare,
      ).expect(503);
      expect(res.body.code).toBe("STORAGE_NOT_CONFIGURED");
      const doc = await seedDocument("a", { status: "available" });
      const link = await request(bare)
        .get(`${DOCS}/${doc.id}/link`)
        .set(w.as("ownerA"))
        .expect(503);
      expect(link.body.code).toBe("STORAGE_NOT_CONFIGURED");
      await request(bare).delete(`${DOCS}/${doc.id}`).set(w.as("ownerA")).expect(204);
      expect((await docRow(doc.id))?.status).toBe("deleted");
    });
  });

  describe("documentos del sistema no se borran (O-68)", () => {
    /** Un PDF que genera el sistema (recibo o liquidacion), sembrado como `migrator`. */
    async function seedSystemDocument(kind: "receipt" | "settlement"): Promise<string> {
      const id = randomUUID();
      await h.migrator.query(
        `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256",
                                 "status","uploadedBy","createdAt","updatedAt")
         VALUES ($1,$2,$3,$4,$5,'sistema.pdf','application/pdf',$6,$7,$8,'available',$9,$10,$10)`,
        [
          id,
          h.seed.a.id,
          kind,
          kind === "receipt" ? "receipt" : "owner_settlement",
          randomUUID(),
          PDF.length,
          documentStorageKey(h.seed.a.id, id),
          sha256(PDF),
          w.userId.ownerA,
          h.clock.now(),
        ],
      );
      return id;
    }

    it.each([
      ["owner", "ownerA"],
      ["admin", "adminA"],
    ] as const)(
      "%s: borrar un recibo o una liquidacion da 422 VALIDATION_ERROR, sin escrituras ni AuditLog",
      async (_role, user) => {
        const ids = [await seedSystemDocument("receipt"), await seedSystemDocument("settlement")];
        const audits = Number(
          (
            await h.migrator.query(
              `SELECT count(*) AS n FROM "AuditLog" WHERE "action" LIKE '%document%'`,
            )
          ).rows[0].n,
        );
        for (const id of ids) {
          const res = await request(app).delete(`${DOCS}/${id}`).set(w.as(user)).expect(422);
          expect(res.body.code).toBe("VALIDATION_ERROR");
          expect(await docRow(id)).toMatchObject({ status: "available", deletedAt: null });
        }
        expect(
          Number(
            (
              await h.migrator.query(
                `SELECT count(*) AS n FROM "AuditLog" WHERE "action" LIKE '%document%'`,
              )
            ).rows[0].n,
          ),
        ).toBe(audits);
      },
    );

    it("los demas documentos se siguen borrando (contrato) y uno ya borrado del sistema sigue dando 422", async () => {
      const doc = await uploadOk();
      await request(app).delete(`${DOCS}/${doc.id}`).set(w.as("ownerA")).expect(204);
      expect((await docRow(doc.id))?.status).toBe("deleted");
      const system = await seedSystemDocument("settlement");
      await h.migrator.query(
        `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now() WHERE "id" = $1`,
        [system],
      );
      await request(app).delete(`${DOCS}/${system}`).set(w.as("ownerA")).expect(422);
    });

    it("un recibo o una liquidacion de otro tenant da 404, igual que uno inexistente", async () => {
      const id = await seedSystemDocument("settlement");
      await request(app).delete(`${DOCS}/${id}`).set(w.as("ownerB")).expect(404);
      await request(app).delete(`${DOCS}/${randomUUID()}`).set(w.as("ownerB")).expect(404);
      expect((await docRow(id))?.status).toBe("available");
    });
  });

  describe("enlace firmado (SEC-24, SEC-25)", () => {
    it("emite una URL de 5 minutos que fuerza la descarga; vence a los 300 s y una firma alterada no sirve", async () => {
      const doc = await uploadOk({ data: PDF, name: "Contrato López.pdf" });
      const issuedAt = h.clock.now();
      const res = await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("ownerA")).expect(200);
      const link = SignedLinkDtoSchema.parse(res.body.data);
      expect(new Date(link.expiresAt).getTime()).toBe(
        issuedAt.getTime() + DOCUMENT_LINK_TTL_SECONDS * 1000,
      );

      // Antes del vencimiento: descarga el contenido, siempre como adjunto y con el tipo guardado.
      const download = storage.fetch(link.url);
      expect(download?.body.equals(PDF)).toBe(true);
      expect(download?.contentType).toBe("application/pdf");
      expect(download?.contentDisposition).toMatch(/^attachment;/);
      h.clock.advance((DOCUMENT_LINK_TTL_SECONDS - 1) * 1000);
      expect(storage.fetch(link.url)).not.toBeNull();
      // Vencida.
      h.clock.advance(2 * 1000);
      expect(storage.fetch(link.url)).toBeNull();
      h.clock.set(issuedAt);

      // Firma alterada, nombre alterado, tipo alterado, o la clave de otro documento con la firma de este.
      const url = new URL(link.url);
      const tamper = (mutate: (u: URL) => void): string => {
        const copy = new URL(url);
        mutate(copy);
        return copy.toString();
      };
      const signature = url.searchParams.get("signature")!;
      expect(
        storage.fetch(
          tamper((u) =>
            u.searchParams.set(
              "signature",
              `${signature.slice(0, -1)}${signature.endsWith("0") ? "1" : "0"}`,
            ),
          ),
        ),
      ).toBeNull();
      expect(storage.fetch(tamper((u) => u.searchParams.set("name", "otro.pdf")))).toBeNull();
      expect(storage.fetch(tamper((u) => u.searchParams.set("type", "image/png")))).toBeNull();
      expect(
        storage.fetch(
          tamper((u) =>
            u.searchParams.set("expires", String(Number(u.searchParams.get("expires")) + 3600)),
          ),
        ),
      ).toBeNull();
      const otherKey = documentStorageKey(h.seed.b.id, randomUUID());
      expect(
        storage.fetch(
          tamper((u) => {
            u.pathname = `/${otherKey}`;
          }),
        ),
      ).toBeNull();
    });

    it("deja un AuditLog `management.document.link_issued` con solo IDs (sin nombre, clave ni URL)", async () => {
      const doc = await uploadOk({ data: PDF, name: "Contrato López.pdf" });
      const res = await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("adminA")).expect(200);
      const rows = (
        await h.migrator.query(
          `SELECT * FROM "AuditLog" WHERE "action" = 'management.document.link_issued'`,
        )
      ).rows as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tenantId: h.seed.a.id,
        userId: w.userId.adminA,
        entity: "Document",
        entityId: doc.id,
        before: null,
        after: null,
      });
      const text = JSON.stringify(rows[0]);
      for (const secret of [
        "López",
        "Contrato",
        "tenants/",
        "fake-r2",
        res.body.data.url as string,
        "signature",
      ]) {
        expect(text).not.toContain(secret);
      }
    });

    it("un documento de otro tenant, inexistente o con id malformado: 404 y sin AuditLog ni URL", async () => {
      const foreign = await seedDocument("b", { status: "available", withObject: true });
      for (const id of [foreign.id, randomUUID()]) {
        const res = await request(app).get(`${DOCS}/${id}/link`).set(w.as("ownerA")).expect(404);
        expect(res.body.code).toBe("NOT_FOUND");
        expect(JSON.stringify(res.body)).not.toContain("http");
      }
      await request(app).get(`${DOCS}/no-es-un-uuid/link`).set(w.as("ownerA")).expect(404);
      const audit = await h.migrator.query(
        `SELECT 1 FROM "AuditLog" WHERE "action" = 'management.document.link_issued'`,
      );
      expect(audit.rowCount).toBe(0);
      expect(storage.calls.filter((c) => c.method === "signedDownloadUrl")).toEqual([]);
    });

    it("H5 · la URL firmada lleva un nombre generico (documento-<id>.<ext>): ni el nombre original ni nada personal", async () => {
      const cases: Array<[FileSpec, string]> = [
        [{ data: PDF, name: "DNI López Juan Pérez.pdf" }, "pdf"],
        [{ data: PNG, name: "Escritura Maria Gómez.png" }, "png"],
        [{ data: JPEG, name: "Foto Carlos Ruiz.jpeg" }, "jpg"],
      ];
      for (const [file, extension] of cases) {
        const doc = await uploadOk(file);
        // El nombre original sigue en el DTO para la UI.
        expect(doc.fileName).toBe(file.name);
        const res = await request(app)
          .get(`${DOCS}/${doc.id}/link`)
          .set(w.as("ownerA"))
          .expect(200);
        const link = SignedLinkDtoSchema.parse(res.body.data);
        expect(link.url.startsWith("https://")).toBe(true);
        const url = new URL(link.url);
        expect(url.searchParams.get("name")).toBe(`documento-${doc.id}.${extension}`);
        expect(url.searchParams.get("name")).toBe(genericDownloadName(doc.id, doc.mimeType));
        expect(decodeURIComponent(link.url)).not.toContain(file.name.split(".")[0]);
        const download = storage.fetch(link.url);
        expect(download?.contentDisposition).toContain(`documento-${doc.id}.${extension}`);
        expect(download?.contentDisposition).not.toMatch(/L[oó]pez|G[oó]mez|Ruiz/);
      }
    });

    it("el almacen se niega a firmar o leer una clave de otro tenant (rechaza antes de tocar el objeto)", async () => {
      const foreign = await seedDocument("b", { status: "available", withObject: true });
      const expiresAt = new Date(h.clock.now().getTime() + 60_000);
      const opts = { fileName: "x.pdf", contentType: "application/pdf" };
      await expect(
        storage.signedDownloadUrl(h.seed.a.id, foreign.key, expiresAt, opts),
      ).rejects.toMatchObject({ code: "rejected" });
      await expect(storage.get(h.seed.a.id, foreign.key)).rejects.toBeInstanceOf(
        DocumentStorageError,
      );
      await expect(storage.delete(h.seed.a.id, foreign.key)).rejects.toMatchObject({
        code: "rejected",
      });
      expect(storage.files.has(foreign.key)).toBe(true);
    });

    it("el documento `pending` o `deleted` responde 409 DOCUMENT_NOT_AVAILABLE", async () => {
      for (const status of ["pending", "deleted"] as const) {
        const doc = await seedDocument("a", {
          status,
          ...(status === "deleted" ? { deletedAt: h.clock.now() } : {}),
          withObject: true,
        });
        const res = await request(app)
          .get(`${DOCS}/${doc.id}/link`)
          .set(w.as("ownerA"))
          .expect(409);
        expect(res.body.code).toBe("DOCUMENT_NOT_AVAILABLE");
      }
    });

    it("tope de enlaces por usuario y hora: el siguiente responde 429 y otro usuario no se ve afectado", async () => {
      const doc = await uploadOk();
      for (let i = 0; i < DOCUMENT_LINKS_PER_USER_PER_HOUR; i += 1) {
        await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("ownerA")).expect(200);
      }
      const limited = await request(app)
        .get(`${DOCS}/${doc.id}/link`)
        .set(w.as("ownerA"))
        .expect(429);
      expect(limited.body.code).toBe("RATE_LIMITED");
      await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("adminA")).expect(200);
      // Pasada la hora, el mismo usuario vuelve a poder.
      h.clock.advance(2 * 3_600_000);
      await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("ownerA")).expect(200);
    });
  });

  describe("limites de la subida (H3 de la revision de GM2)", () => {
    const tinyPdf = { data: PDF, name: "contrato.pdf", type: "application/pdf" };

    it(`tope de subidas por usuario y hora: la ${DOCUMENT_UPLOADS_PER_USER_PER_HOUR + 1} responde 429 con Retry-After antes de leer el archivo; otro usuario no se ve afectado`, async () => {
      for (let i = 0; i < DOCUMENT_UPLOADS_PER_USER_PER_HOUR; i += 1) {
        await upload("ownerA", contractFields(), tinyPdf).expect(201);
      }
      const limited = await upload("ownerA", contractFields(), tinyPdf).expect(429);
      expect(limited.body.code).toBe("RATE_LIMITED");
      expect(Number(limited.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      expect(await documents()).toHaveLength(DOCUMENT_UPLOADS_PER_USER_PER_HOUR);
      await upload("adminA", contractFields(), tinyPdf).expect(201);
      // Pasada la hora, el mismo usuario vuelve a poder.
      h.clock.advance(2 * 3_600_000);
      await upload("ownerA", contractFields(), tinyPdf).expect(201);
    });

    it(`tope de subidas SIMULTANEAS por usuario (${DEFAULT_UPLOADS_PER_USER}): la que sobra da 429 sin esperar ni dejar filas, y al liberarse las otras terminan en 201`, async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      storage.beforePut = () => gate;
      const puts = () => storage.calls.filter((call) => call.method === "put").length;
      const inFlight = Array.from({ length: DEFAULT_UPLOADS_PER_USER }, () =>
        upload("ownerA", contractFields(), tinyPdf).then((res) => res),
      );
      await expect.poll(puts, { timeout: 20_000 }).toBe(DEFAULT_UPLOADS_PER_USER);
      // Con las subidas en curso (reteniendo su cupo) otra del mismo usuario se rechaza al instante.
      const extra = await upload("ownerA", contractFields(), tinyPdf).expect(429);
      expect(extra.body.code).toBe("RATE_LIMITED");
      expect(Number(extra.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      expect(puts()).toBe(DEFAULT_UPLOADS_PER_USER);
      // Otro usuario del MISMO tenant tampoco tiene cupo (tope por tenant); un usuario de otro tenant tiene el suyo.
      const sameTenant = await upload("adminA", contractFields(), tinyPdf).expect(429);
      expect(sameTenant.body.code).toBe("RATE_LIMITED");
      const other = upload("ownerB", contractFields(contractB), tinyPdf).then((res) => res);
      await expect.poll(puts, { timeout: 20_000 }).toBe(DEFAULT_UPLOADS_PER_USER + 1);
      release();
      const results = await Promise.all([...inFlight, other]);
      expect(results.map((res) => res.status)).toEqual(
        Array<number>(DEFAULT_UPLOADS_PER_USER + 1).fill(201),
      );
      // El cupo se libera: el mismo usuario vuelve a subir.
      storage.beforePut = undefined;
      await upload("ownerA", contractFields(), tinyPdf).expect(201);
      expect((await documents()).every((row) => row.status === "available")).toBe(true);
    });
  });

  describe("cupo y plazo ANTES de leer el cuerpo (N1, 2.ª verificacion de GM2)", () => {
    const BOUNDARY = "----smartpropslowboundary";
    const tinyPdf = () => ({ data: PDF, name: "contrato.pdf", type: "application/pdf" });
    const preamble = (ownerId: string): Buffer =>
      Buffer.from(
        [
          ["kind", "contract"],
          ["ownerType", "lease_contract"],
          ["ownerId", ownerId],
        ]
          .map(
            ([name, value]) =>
              `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
          )
          .join("") +
          `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="c.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.7\n`,
      );

    interface Slow {
      /** Estado de la respuesta (`undefined` mientras no llego). */
      status: () => number | undefined;
      /** Resuelve con el estado cuando llega la respuesta. */
      done: Promise<number>;
      stop: () => void;
    }

    let server: http.Server | undefined;
    let port = 0;
    let slowOnes: Slow[] = [];

    const listen = async (target: typeof app): Promise<void> => {
      const created = http.createServer(target);
      server = created;
      await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve));
      port = (created.address() as AddressInfo).port;
    };
    afterEach(async () => {
      for (const slow of slowOnes) slow.stop();
      slowOnes = [];
      const current = server;
      server = undefined;
      if (!current) return;
      current.closeAllConnections();
      await new Promise<void>((resolve) => current.close(() => resolve()));
    });

    /** Sube un multipart "goteado": manda el inicio y despues un byte cada `dripMs`, sin terminar nunca. */
    function slowUpload(user: UserKey, dripMs = 100): Slow {
      let status: number | undefined;
      const req = http.request({
        host: "127.0.0.1",
        port,
        method: "POST",
        path: DOCS,
        headers: {
          ...w.as(user),
          "Content-Type": `multipart/form-data; boundary=${BOUNDARY}`,
          "Transfer-Encoding": "chunked",
        },
      });
      const done = new Promise<number>((resolve) => {
        req.on("response", (res) => {
          status = res.statusCode ?? 0;
          res.resume();
          resolve(status);
        });
        // Un corte del servidor sin respuesta no es un fallo de la prueba por si mismo.
        req.on("error", () => resolve(status ?? -1));
      });
      req.write(preamble(contractA));
      const timer = setInterval(() => {
        if (!req.destroyed && status === undefined) req.write("x");
      }, dripMs);
      const stop = (): void => {
        clearInterval(timer);
        req.destroy();
      };
      const slow = { status: () => status, done, stop };
      slowOnes.push(slow);
      return slow;
    }

    it("un cuerpo goteado que no termina en el plazo responde 408, no deja filas ni objetos, y libera el cupo", async () => {
      const limited = h.build({}, undefined, {
        documents: { storage, uploadLimits: { bodyTimeoutMs: 400 } },
      }).app;
      await listen(limited);
      const startedAt = Date.now();
      const slow = slowUpload("ownerA");
      expect(await slow.done).toBe(408);
      const elapsed = Date.now() - startedAt;
      expect(elapsed).toBeGreaterThanOrEqual(350);
      expect(elapsed).toBeLessThan(10_000);
      expect(await documents()).toHaveLength(0);
      expect(storage.calls.filter((call) => call.method === "put")).toHaveLength(0);
      // El cupo vuelve: el mismo usuario sube normal.
      await upload("ownerA", contractFields(), tinyPdf(), limited).expect(201);
    });

    it("subidas lentas simultaneas del mismo usuario: la que supera el cupo recibe 429 sin esperar el cuerpo", async () => {
      await listen(app);
      const three = [slowUpload("ownerA"), slowUpload("ownerA"), slowUpload("ownerA")];
      // Exactamente una (la que no encontro cupo) responde enseguida, con su cuerpo todavia sin terminar.
      await expect
        .poll(() => three.filter((slow) => slow.status() !== undefined).length, {
          timeout: 15_000,
        })
        .toBe(1);
      expect(three.find((slow) => slow.status() !== undefined)?.status()).toBe(429);
      expect(three.filter((slow) => slow.status() === undefined)).toHaveLength(
        DEFAULT_UPLOADS_PER_USER,
      );
      // Un usuario de otro tenant no se ve afectado (el del mismo tenant tampoco tiene cupo: tope por tenant).
      await upload("adminA", contractFields(), tinyPdf()).expect(429);
      await upload("ownerB", contractFields(contractB), tinyPdf()).expect(201);
      expect(await documents("a")).toHaveLength(0);
      expect(await documents("b")).toHaveLength(1);
    });

    it("el cupo se libera cuando el cliente aborta la subida", async () => {
      await listen(app);
      const slows = [slowUpload("ownerA"), slowUpload("ownerA")];
      // Con las dos en curso, una tercera del mismo usuario no tiene cupo. La subida de sondeo puede
      // llegar al cupo antes que una lenta (la lenta recibe 429): esa lenta se relanza y se vuelve a sondear.
      await expect
        .poll(
          async () => {
            slows.forEach((slow, i) => {
              if (slow.status() !== undefined) slows[i] = slowUpload("ownerA");
            });
            const probe = (await upload("ownerA", contractFields(), tinyPdf())).status;
            return probe === 429 && slows.every((slow) => slow.status() === undefined);
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      const [first, second] = slows as [Slow, Slow];
      expect(first.status()).toBeUndefined();
      expect(second.status()).toBeUndefined();
      // El cliente aborta una: su cupo vuelve y la otra sigue ocupando el suyo.
      first.stop();
      await expect
        .poll(async () => (await upload("ownerA", contractFields(), tinyPdf())).status, {
          timeout: 15_000,
        })
        .toBe(201);
      expect(second.status()).toBeUndefined();
    });
  });

  describe("dueño borrado mientras se sube (N2)", () => {
    it("si el borrador desaparece durante la subida, responde 404, el documento queda `deleted` y el objeto se borra", async () => {
      storage.beforePut = async () => {
        await h.migrator.query(`DELETE FROM "LeaseContract" WHERE "id" = $1`, [contractA]);
      };
      await upload("ownerA", contractFields(), {
        data: PDF,
        name: "contrato.pdf",
        type: "application/pdf",
      }).expect(404);
      const rows = await documents();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("deleted");
      expect(rows[0]?.deletedAt).not.toBeNull();
      expect(storage.files.has(documentStorageKey(h.seed.a.id, String(rows[0]?.id)))).toBe(false);
      await request(app)
        .get(`${DOCS}/${String(rows[0]?.id)}/link`)
        .set(w.as("ownerA"))
        .expect(409);
    });
  });

  describe("documentos de un borrador borrado (H4)", () => {
    it("borrar el borrador marca `deleted` sus documentos en la misma transaccion, con un AuditLog de solo IDs; los de otro contrato y otro tenant no cambian", async () => {
      const otherContract = await seedDraftContract(h.migrator, h.seed.a.id);
      const mine = await uploadOk({ data: PDF, name: "Contrato López.pdf" });
      const second = await uploadOk({ data: PNG, name: "Anexo.png" });
      const keep = (
        await upload("ownerA", contractFields(otherContract), {
          data: PDF,
          name: "Otro.pdf",
        }).expect(201)
      ).body.data.id as string;
      const foreign = await seedDocument("b", { status: "available", withObject: true });

      await request(app)
        .delete(`${MANAGEMENT_BASE_PATH}/contracts/${contractA}`)
        .set(w.as("ownerA"))
        .expect(204);

      for (const doc of [mine, second]) {
        const row = await docRow(doc.id);
        expect(row?.status, doc.id).toBe("deleted");
        expect((row?.deletedAt as Date).toISOString()).toBe(h.clock.now().toISOString());
        await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("ownerA")).expect(409);
      }
      expect((await docRow(keep))?.status).toBe("available");
      expect((await docRow(foreign.id))?.status).toBe("available");
      const audits = (
        await h.migrator.query(
          `SELECT "entityId","before","after" FROM "AuditLog" WHERE "action" = 'management.document.deleted'`,
        )
      ).rows as Array<{ entityId: string; before: unknown; after: unknown }>;
      expect(audits.map((row) => row.entityId).sort()).toEqual([mine.id, second.id].sort());
      expect(JSON.stringify(audits)).not.toMatch(/L[oó]pez|Anexo|tenants\//);
      // El objeto se purga con el barrido (a los 7 dias), como cualquier borrado logico.
      expect(storage.files.has(documentStorageKey(h.seed.a.id, mine.id))).toBe(true);
    });
  });

  describe("borrado logico", () => {
    it("pasa a `deleted` con la fecha del reloj, deja de listarse y de descargarse, y el objeto sigue hasta el barrido", async () => {
      const doc = await uploadOk();
      await request(app).delete(`${DOCS}/${doc.id}`).set(w.as("adminA")).expect(204);
      const row = await docRow(doc.id);
      expect(row?.status).toBe("deleted");
      expect((row?.deletedAt as Date).toISOString()).toBe(h.clock.now().toISOString());
      expect(row?.purgedAt).toBeNull();
      expect(storage.files.has(documentStorageKey(h.seed.a.id, doc.id))).toBe(true);
      const list = await request(app)
        .get(DOCS)
        .query({ ownerType: "lease_contract", ownerId: contractA })
        .set(w.as("ownerA"))
        .expect(200);
      expect(list.body.data).toEqual([]);
      await request(app).get(`${DOCS}/${doc.id}/link`).set(w.as("ownerA")).expect(409);
      // Repetirlo no cambia nada.
      h.clock.advance(60_000);
      await request(app).delete(`${DOCS}/${doc.id}`).set(w.as("ownerA")).expect(204);
      // Un solo AuditLog (el repetido no cambia nada), con el usuario que borro y solo IDs.
      const audit = (
        await h.migrator.query(
          `SELECT * FROM "AuditLog" WHERE "action" = 'management.document.deleted'`,
        )
      ).rows as Array<Record<string, unknown>>;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        tenantId: h.seed.a.id,
        userId: w.userId.adminA,
        entity: "Document",
        entityId: doc.id,
        before: null,
        after: null,
      });
      expect(JSON.stringify(audit[0])).not.toContain("contrato.pdf");
      expect(JSON.stringify(audit[0])).not.toContain("tenants/");
      expect(((await docRow(doc.id))?.deletedAt as Date).toISOString()).toBe(
        new Date(h.clock.now().getTime() - 60_000).toISOString(),
      );
    });

    it("un documento de otro tenant, inexistente o `pending`: 404 / 404 / 409 y no cambia nada", async () => {
      const foreign = await seedDocument("b", { status: "available" });
      const res = await request(app)
        .delete(`${DOCS}/${foreign.id}`)
        .set(w.as("ownerA"))
        .expect(404);
      expect(res.body.code).toBe("NOT_FOUND");
      await request(app).delete(`${DOCS}/${randomUUID()}`).set(w.as("ownerA")).expect(404);
      expect((await docRow(foreign.id))?.status).toBe("available");
      const pending = await seedDocument("a", { status: "pending" });
      const conflict = await request(app)
        .delete(`${DOCS}/${pending.id}`)
        .set(w.as("ownerA"))
        .expect(409);
      expect(conflict.body.code).toBe("DOCUMENT_NOT_AVAILABLE");
      expect((await docRow(pending.id))?.status).toBe("pending");
      const audit = await h.migrator.query(
        `SELECT 1 FROM "AuditLog" WHERE "action" = 'management.document.deleted'`,
      );
      expect(audit.rowCount).toBe(0);
    });
  });

  describe("barrido `management-sweep` (documentos)", () => {
    const run = (store: DocumentStorage = storage, tenantIds?: string[]) =>
      runManagementSweep(
        { sequelize: h.sequelize, storage: store },
        h.clock,
        tenantIds ? { tenantIds } : {},
      );
    const minutes = (n: number) => new Date(h.clock.now().getTime() - n * 60_000);
    const days = (n: number) => new Date(h.clock.now().getTime() - n * 86_400_000);

    it("descarta los `pending` de mas de 1 hora y deja los recientes", async () => {
      const old = await seedDocument("a", {
        status: "pending",
        createdAt: minutes(DOCUMENT_PENDING_MAX_AGE_MINUTES + 1),
      });
      const fresh = await seedDocument("a", {
        status: "pending",
        createdAt: minutes(DOCUMENT_PENDING_MAX_AGE_MINUTES - 1),
      });
      const available = await seedDocument("a", {
        status: "available",
        createdAt: minutes(500),
        withObject: true,
      });
      const summary = await run();
      expect(summary.documents.pendingDiscarded).toBe(1);
      const oldRow = await docRow(old.id);
      expect(oldRow?.status).toBe("deleted");
      expect((oldRow?.deletedAt as Date).toISOString()).toBe(h.clock.now().toISOString());
      expect((await docRow(fresh.id))?.status).toBe("pending");
      expect((await docRow(available.id))?.status).toBe("available");
    });

    it("la subida que fallo queda `pending` y el barrido la limpia una hora despues", async () => {
      storage.unavailable = true;
      await upload("ownerA", contractFields(), { data: PDF, name: "a.pdf" }).expect(503);
      storage.unavailable = false;
      await run();
      expect((await documents())[0]?.status).toBe("pending");
      h.clock.advance((DOCUMENT_PENDING_MAX_AGE_MINUTES + 1) * 60_000);
      await run();
      expect((await documents())[0]?.status).toBe("deleted");
    });

    it("borra el objeto de los `deleted` a los 7 dias (no antes), fija `purgedAt` y no toca el resto", async () => {
      const due = await seedDocument("a", {
        status: "deleted",
        deletedAt: days(DOCUMENT_DELETED_RETENTION_DAYS),
        withObject: true,
      });
      const early = await seedDocument("a", {
        status: "deleted",
        deletedAt: new Date(days(DOCUMENT_DELETED_RETENTION_DAYS).getTime() + 1000),
        withObject: true,
      });
      const live = await seedDocument("a", { status: "available", withObject: true });
      const summary = await run();
      expect(summary.documents.purged).toBe(1);
      expect(storage.files.has(due.key)).toBe(false);
      expect(storage.files.has(early.key)).toBe(true);
      expect(storage.files.has(live.key)).toBe(true);
      expect(((await docRow(due.id))?.purgedAt as Date).toISOString()).toBe(
        h.clock.now().toISOString(),
      );
      expect((await docRow(early.id))?.purgedAt).toBeNull();

      // Un segundo dia: el que faltaba vence.
      h.clock.advance(2000);
      await run();
      expect(storage.files.has(early.key)).toBe(false);
      expect((await docRow(early.id))?.purgedAt).not.toBeNull();
    });

    it("es idempotente: la segunda pasada no hace nada ni vuelve a llamar al almacen", async () => {
      await seedDocument("a", { status: "pending", createdAt: minutes(120) });
      await seedDocument("a", { status: "deleted", deletedAt: days(10), withObject: true });
      const first = await run();
      expect(first.documents).toMatchObject({ pendingDiscarded: 1, purged: 1 });
      // El `pending` descartado recien pasa a `deleted` hoy: su objeto se purga a los 7 dias.
      const deletes = storage.calls.filter((c) => c.method === "delete").length;
      const before = (await documents()).map((d) => [d.id, d.status, d.purgedAt]);
      const second = await run();
      expect(second.documents).toEqual({ pendingDiscarded: 0, purged: 0, purgeFailed: 0 });
      expect(storage.calls.filter((c) => c.method === "delete").length).toBe(deletes);
      expect((await documents()).map((d) => [d.id, d.status, d.purgedAt])).toEqual(before);
    });

    it("un fallo del almacen no marca `purgedAt` y se reintenta en la pasada siguiente", async () => {
      const doc = await seedDocument("a", {
        status: "deleted",
        deletedAt: days(8),
        withObject: true,
      });
      storage.unavailable = true;
      const failed = await run();
      expect(failed.documents).toMatchObject({ purged: 0, purgeFailed: 1 });
      expect((await docRow(doc.id))?.purgedAt).toBeNull();
      storage.unavailable = false;
      const retried = await run();
      expect(retried.documents).toMatchObject({ purged: 1, purgeFailed: 0 });
      expect(storage.files.has(doc.key)).toBe(false);
    });

    it("un objeto que ya no existe en el almacen igual se marca como purgado", async () => {
      const doc = await seedDocument("a", { status: "deleted", deletedAt: days(9) });
      await run();
      expect((await docRow(doc.id))?.purgedAt).not.toBeNull();
    });

    it("sin almacen configurado descarta los `pending` pero no purga y no cuenta error", async () => {
      const store = new (
        await import("../../src/integrations/document-storage/index.js")
      ).NotConfiguredDocumentStorage();
      const pending = await seedDocument("a", { status: "pending", createdAt: minutes(120) });
      const due = await seedDocument("a", { status: "deleted", deletedAt: days(30) });
      const summary = await run(store);
      expect(summary).toMatchObject({ storageNotConfigured: true, tenantErrors: 0 });
      expect(summary.documents.pendingDiscarded).toBe(1);
      expect((await docRow(pending.id))?.status).toBe("deleted");
      expect((await docRow(due.id))?.purgedAt).toBeNull();
    });

    it("trabaja un tenant por transaccion: procesa A y B, y con `tenantIds` no toca al otro (SEC-09/SEC-12)", async () => {
      const a = await seedDocument("a", {
        status: "deleted",
        deletedAt: days(10),
        withObject: true,
      });
      const b = await seedDocument("b", {
        status: "deleted",
        deletedAt: days(10),
        withObject: true,
      });
      const bPending = await seedDocument("b", { status: "pending", createdAt: minutes(300) });

      const onlyA = await run(storage, [h.seed.a.id]);
      expect(onlyA.tenants).toBe(1);
      expect(storage.files.has(a.key)).toBe(false);
      expect(storage.files.has(b.key)).toBe(true);
      expect((await docRow(b.id))?.purgedAt).toBeNull();
      expect((await docRow(bPending.id))?.status).toBe("pending");

      const both = await run();
      expect(both.tenants).toBe(2);
      expect(storage.files.has(b.key)).toBe(false);
      expect((await docRow(b.id))?.purgedAt).not.toBeNull();
      expect((await docRow(bPending.id))?.status).toBe("deleted");
      // Cada borrado uso la clave del tenant que corria (nunca una ajena).
      for (const call of storage.calls.filter((c) => c.method === "delete")) {
        expect([a.key, b.key]).toContain(call.key);
      }
    });

    it("barre igual a un tenant que perdio la feature `management` (privacidad: no quedan objetos borrados sin purgar)", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.b.id]);
      const b = await seedDocument("b", {
        status: "deleted",
        deletedAt: days(10),
        withObject: true,
      });
      const bPending = await seedDocument("b", { status: "pending", createdAt: minutes(300) });
      const summary = await run();
      expect(summary.tenants).toBe(2);
      expect(storage.files.has(b.key)).toBe(false);
      expect((await docRow(b.id))?.purgedAt).not.toBeNull();
      expect((await docRow(bPending.id))?.status).toBe("deleted");
    });

    it("el error de un tenant no frena a los demas", async () => {
      const a = await seedDocument("a", {
        status: "deleted",
        deletedAt: days(10),
        withObject: true,
      });
      const b = await seedDocument("b", {
        status: "deleted",
        deletedAt: days(10),
        withObject: true,
      });
      let first = true;
      const flaky: DocumentStorage = {
        put: (t, i) => storage.put(t, i),
        get: (t, k) => storage.get(t, k),
        signedDownloadUrl: (t, k, e, o) => storage.signedDownloadUrl(t, k, e, o),
        delete: (t, k) => {
          if (first) {
            first = false;
            return Promise.reject(new DocumentStorageError("unavailable", "caido"));
          }
          return storage.delete(t, k);
        },
      };
      const summary = await run(flaky);
      expect(summary.documents).toMatchObject({ purged: 1, purgeFailed: 1 });
      expect([a.key, b.key].filter((k) => storage.files.has(k))).toHaveLength(1);
    });
  });
});

/**
 * H3 · Rafagas de subidas contra un pool chico (mismo criterio que M3-08). Una subida retiene la conexion de la transaccion de su
 * request mientras sube el objeto y necesita OTRA para confirmar `pending` y `available`: con tantas subidas como conexiones,
 * todas esperarian a todas hasta el timeout de adquisicion (500). El tope de subidas simultaneas por proceso (menos que la mitad
 * del pool) lo evita: lo que sobra se rechaza con 429 sin retener nada.
 */
describe("gestion · documentos · rafaga de subidas contra un pool chico (H3)", () => {
  const POOL = 3;
  const BURST = POOL * 4;
  let h: AuthHarness;
  let w: InventoryWorld;
  let storage: FakeDocumentStorage;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let contract: string;

  beforeAll(async () => {
    // `acquireMs` corto: con espera circular la prueba falla en segundos y no en 60 s.
    h = await startAuthHarness({ poolMax: POOL, acquireMs: 4_000 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    await h.migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
      [h.seed.a.id],
    );
    // La siembra comun deja un documento por tenant: esta suite parte sin documentos.
    await h.migrator.query(`DELETE FROM "Document"`);
    contract = await seedDraftContract(h.migrator, h.seed.a.id);
    storage = new FakeDocumentStorage(h.clock);
    ({ app } = h.build({}, undefined, { documents: { storage } }));
  });

  const send = (user: Parameters<InventoryWorld["as"]>[0]) =>
    request(app)
      .post(`${MANAGEMENT_BASE_PATH}/documents`)
      .set(w.as(user))
      .field("kind", "contract")
      .field("ownerType", "lease_contract")
      .field("ownerId", contract)
      .attach("file", PDF, { filename: "contrato.pdf", contentType: "application/pdf" })
      .then((res) => res);

  it("una rafaga de subidas lentas (4 veces el pool) de varios usuarios termina sin 5xx ni esperar el timeout: algunas 201 y el resto 429 con Retry-After", async () => {
    // Cada subida tarda en el almacen: mientras tanto retiene la conexion de su request.
    storage.beforePut = () => new Promise((resolve) => setTimeout(resolve, 300));
    const users = ["ownerA", "adminA", "agentA"] as const;
    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: BURST }, (_, index) => send(users[index % users.length]!)),
    );
    const statuses = results.map((res) => res.status);
    expect(statuses.filter((status) => status >= 500)).toEqual([]);
    expect(statuses.every((status) => status === 201 || status === 429)).toBe(true);
    expect(statuses.filter((status) => status === 201).length).toBeGreaterThanOrEqual(1);
    for (const res of results.filter((r) => r.status === 429)) {
      expect(res.body.code).toBe("RATE_LIMITED");
      expect(Number(res.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    }
    // Nadie espero una conexion retenida por otro request hasta el timeout de adquisicion.
    expect(Date.now() - started).toBeLessThan(3_500);
    // Sin filas colgadas: lo aceptado esta `available` y lo rechazado no dejo nada.
    const rows = (await h.migrator.query(`SELECT "status" FROM "Document"`)).rows as Array<{
      status: string;
    }>;
    expect(rows.every((row) => row.status === "available")).toBe(true);
    expect(rows.length).toBe(statuses.filter((status) => status === 201).length);
    // Los cupos se devolvieron: una subida posterior entra.
    storage.beforePut = undefined;
    await send("ownerA").then((res) => expect(res.status).toBe(201));
  });
});
