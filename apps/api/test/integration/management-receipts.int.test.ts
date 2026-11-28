import { createHash, randomUUID } from "node:crypto";
import {
  documentStorageKey,
  DOCUMENT_LINK_TTL_SECONDS,
  ReceiptDtoSchema,
  RECEIPT_LEGEND,
  RECEIPT_VOID_MARK,
  SignedLinkDtoSchema,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  FakeDocumentStorage,
  NotConfiguredDocumentStorage,
} from "../../src/integrations/document-storage/index.js";
import {
  findUngatedManagementRoutes,
  listManagementRoutes,
  MANAGEMENT_BASE_PATH,
} from "../../src/modules/management/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { extractPdfText } from "../../test-utils/pdf-text.js";

/**
 * Recibos y su PDF (GM4-05; L17-23, L17-24, L22; FUN-21; D47, D48 O-46). Postgres real con RLS y dos tenants (A y B, cada uno con su
 * cobro y su recibo sembrados por GM4-02), el almacen FALSO de documentos y el PDF leido de vuelta con `pdfjs-dist`. Cubre: el recibo
 * (`ReceiptDto`), el enlace firmado de 5 minutos, el `Document` creado UNA vez (dos pedidos concurrentes: uno solo), la anulacion
 * (otro `Document` con «ANULADO»; `Receipt.documentId` no cambia), los roles (el agente solo con `agentsCanCollect`), el 404 entre
 * tenants, el `AuditLog` sin datos personales y la caida del almacen.
 */

const MGMT = MANAGEMENT_BASE_PATH;

describe("gestion · recibos (GM4-05)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let storage: FakeDocumentStorage;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let registry: ReturnType<AuthHarness["build"]>["registry"];

  const receiptUrl = (paymentId: string) => `${MGMT}/payments/${paymentId}/receipt`;
  const pdfUrl = (receiptId: string) => `${MGMT}/receipts/${receiptId}/pdf`;
  const A = () => h.seed.a;
  const B = () => h.seed.b;

  beforeAll(async () => {
    // Pool holgado: cada pedido de PDF usa una conexion para el request y otra para la fila `pending` (transaccion independiente).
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
    await h.migrator.query(
      `UPDATE "Tenant" SET "legalName" = 'Inmobiliaria Prueba A S. R. L.', "cuit" = '30-71234567-8' WHERE "id" = $1`,
      [A().id],
    );
    storage = new FakeDocumentStorage(h.clock);
    ({ app, registry } = h.build({}, undefined, { documents: { storage } }));
  });

  // --- ayudas ---------------------------------------------------------------------------------------------------------

  type UserKey = Parameters<InventoryWorld["as"]>[0];
  const getAs = (user: UserKey, url: string) => request(app).get(url).set(w.as(user));
  const rows = async <T extends Record<string, unknown>>(sql: string, bind: unknown[] = []) =>
    (await h.migrator.query(sql, bind)).rows as T[];
  const receiptDocs = (tenantId: string = A().id) =>
    rows<{
      id: string;
      fileName: string;
      status: string;
      kind: string;
      ownerType: string;
      ownerId: string;
      mimeType: string;
      sizeBytes: string;
      storageKey: string;
      sha256: string | null;
      uploadedBy: string;
    }>(
      `SELECT * FROM "Document" WHERE "tenantId" = $1 AND "ownerType" = 'receipt' ORDER BY "createdAt", "id"`,
      [tenantId],
    );
  const receiptRow = async (id: string) =>
    (
      await rows<{ documentId: string | null; voidedAt: Date | null }>(
        `SELECT * FROM "Receipt" WHERE "id" = $1`,
        [id],
      )
    )[0]!;
  const audits = () =>
    rows<Record<string, unknown>>(
      `SELECT * FROM "AuditLog" WHERE "action" = 'management.receipt.pdf_link_issued' ORDER BY "createdAt"`,
    );
  const textOf = async (key: string) =>
    (await extractPdfText(storage.files.get(key)!.body)).pages.join(" ");

  /**
   * Anula el recibo sembrado de A como el servicio de cobros (L22): reversa del asiento, cobro `reversed` y recibo con `voidedAt`, en
   * UNA transaccion (los disparadores diferidos validan que el recibo esta anulado si y solo si el cobro esta revertido).
   */
  async function voidReceipt(
    tenant: "a" | "b" = "a",
    voidedAt = "2026-11-12T01:00:00Z",
  ): Promise<void> {
    const seed = h.seed[tenant];
    await h.migrator.query("BEGIN");
    try {
      const reversal = (
        await h.migrator.query<{ id: string }>(
          // La reversa tiene el mismo origen que el asiento original.
          `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","reversesTransactionId","reasonCode")
           SELECT "tenantId",'reversal',GREATEST("occurredOn", date '2026-11-12'),"sourceType","sourceId",$3,"id",'duplicate'
             FROM "LedgerTransaction" WHERE "id" = $2 AND "tenantId" = $1 RETURNING "id"`,
          [seed.id, seed.ledgerTransactionId, `gm4-05:${randomUUID()}`],
        )
      ).rows[0]!.id;
      const income = (
        await h.migrator.query<{ id: string }>(
          `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1'`,
          [seed.id],
        )
      ).rows[0]!.id;
      await h.migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'credit',$5,'ARS'), ($1,$2,2,$4,'debit',$5,'ARS')`,
        [seed.id, reversal, seed.ledgerAccountId, income, seed.ledgerAmount],
      );
      await h.migrator.query(
        `UPDATE "LeasePayment" SET "status" = 'reversed', "reversedAt" = $3, "reversalTransactionId" = $4,
                "reversalReasonCode" = 'duplicate', "reversalNote" = 'cobro duplicado', "updatedAt" = now()
          WHERE "id" = $1 AND "tenantId" = $2`,
        [seed.leasePaymentId, seed.id, voidedAt, reversal],
      );
      await h.migrator.query(
        `UPDATE "Receipt" SET "voidedAt" = $3, "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
        [seed.receiptId, seed.id, voidedAt],
      );
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  const snapshotB = async () => ({
    docs: await receiptDocs(B().id),
    receipt: await receiptRow(B().receiptId),
    objects: [...storage.files.keys()].filter((key) => key.startsWith(`tenants/${B().id}/`)),
  });

  // --- pruebas --------------------------------------------------------------------------------------------------------

  describe("registro de rutas", () => {
    it("las dos rutas pasan por requireFeature('management') y la suscripcion; owner, admin y agent (el servicio decide al agente)", () => {
      expect(findUngatedManagementRoutes(registry)).toEqual([]);
      const mine = listManagementRoutes(registry).filter(
        (r) => r.path.endsWith("/receipt") || r.path.startsWith(`${MGMT}/receipts/`),
      );
      expect(mine.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort()).toEqual(
        [`GET ${MGMT}/payments/:id/receipt`, `GET ${MGMT}/receipts/:id/pdf`].sort(),
      );
      for (const route of mine) {
        expect(route.roles).toEqual(["owner", "admin", "agent"]);
        expect(route.feature).toBe("management");
        expect(route.subscription).toBe("required");
      }
    });
  });

  describe("GET /payments/:id/receipt", () => {
    it("devuelve el recibo del cobro con el contrato de ReceiptDto y sin honorarios ni partes de propietario", async () => {
      const res = await getAs("ownerA", receiptUrl(A().leasePaymentId)).expect(200);
      const dto = ReceiptDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        id: A().receiptId,
        paymentId: A().leasePaymentId,
        pointOfSale: 1,
        number: 1,
        label: "R 0001-00000001",
        voidedAt: null,
        hasDocument: false,
        amount: A().leasePaymentAmount,
        principalAmount: A().leasePaymentAmount,
        lateFeeAmount: 0,
        currency: "ARS",
        method: "cash",
        reference: null,
        lessee: { id: A().lesseePersonId, name: A().lesseePersonName },
      });
      expect(dto.allocations).toEqual([
        expect.objectContaining({
          id: A().paymentAllocationId,
          installmentId: A().installmentId,
          installmentLineId: A().installmentLineId,
          lineKind: "rent",
          kind: "line",
          amount: A().leasePaymentAmount,
        }),
      ]);
      const text = JSON.stringify(res.body);
      for (const forbidden of [
        "ownerShare",
        "feeAmount",
        "adminFee",
        "grossAmount",
        A().ownerPersonName,
        "tenantId",
        "storageKey",
      ]) {
        expect(text).not.toContain(forbidden);
      }
    });

    it("sin sesion 401; sin la feature 403 FEATURE_NOT_AVAILABLE", async () => {
      await request(app).get(receiptUrl(A().leasePaymentId)).expect(401);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [A().id]);
      const res = await getAs("ownerA", receiptUrl(A().leasePaymentId)).expect(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
    });

    it("un cobro de otro tenant, inexistente o con id malformado: 404 y el cuerpo no trae datos de B", async () => {
      for (const id of [B().leasePaymentId, randomUUID(), "no-es-un-uuid"]) {
        const res = await getAs("ownerA", receiptUrl(id)).expect(404);
        expect(res.body.code).toBe("NOT_FOUND");
        const text = JSON.stringify(res.body);
        for (const marker of [
          B().lesseePersonName,
          String(B().leasePaymentAmount),
          B().receiptId,
        ]) {
          expect(text).not.toContain(marker);
        }
      }
    });

    it("roles: owner y admin ven el recibo; el agente solo con agentsCanCollect (403 FORBIDDEN si no)", async () => {
      await getAs("ownerA", receiptUrl(A().leasePaymentId)).expect(200);
      await getAs("adminA", receiptUrl(A().leasePaymentId)).expect(200);
      const denied = await getAs("agentA", receiptUrl(A().leasePaymentId)).expect(403);
      expect(denied.body.code).toBe("FORBIDDEN");
      await h.migrator.query(
        `UPDATE "ManagementSettings" SET "agentsCanCollect" = true WHERE "tenantId" = $1`,
        [A().id],
      );
      const ok = await getAs("agentA", receiptUrl(A().leasePaymentId)).expect(200);
      expect(JSON.stringify(ok.body)).not.toContain("ownerShare");
      // El permiso de A no abre el recibo de B.
      await getAs("agentA", receiptUrl(B().leasePaymentId)).expect(404);
    });

    it("un recibo anulado conserva su numero y muestra voidedAt", async () => {
      await voidReceipt();
      const dto = ReceiptDtoSchema.parse(
        (await getAs("ownerA", receiptUrl(A().leasePaymentId)).expect(200)).body.data,
      );
      expect(dto.voidedAt).toBe("2026-11-12T01:00:00.000Z");
      expect(dto.label).toBe("R 0001-00000001");
    });
  });

  describe("GET /receipts/:id/pdf · primera vez (L17-23)", () => {
    it("renderiza el PDF, lo guarda en R2 como Document y devuelve un enlace firmado de 5 minutos con su AuditLog", async () => {
      const res = await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const link = SignedLinkDtoSchema.parse(res.body.data);
      expect(link.url).toMatch(/^https:\/\/fake-r2\.test\//);
      expect(link.expiresAt).toBe(
        new Date(h.clock.now().getTime() + DOCUMENT_LINK_TTL_SECONDS * 1000).toISOString(),
      );

      const docs = await receiptDocs();
      expect(docs).toHaveLength(1);
      const doc = docs[0]!;
      expect(doc).toMatchObject({
        kind: "receipt",
        ownerType: "receipt",
        ownerId: A().receiptId,
        mimeType: "application/pdf",
        status: "available",
        fileName: "recibo-0001-00000001.pdf",
        uploadedBy: w.userId.ownerA,
        storageKey: documentStorageKey(A().id, doc.id),
      });
      const body = storage.files.get(doc.storageKey)!.body;
      expect(storage.files.get(doc.storageKey)!.contentType).toBe("application/pdf");
      expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(doc.sha256).toBe(createHash("sha256").update(body).digest("hex"));
      expect(Number(doc.sizeBytes)).toBe(body.length);
      expect((await receiptRow(A().receiptId)).documentId).toBe(doc.id);

      // El enlace sale del objeto del tenant y nada mas.
      const signed = storage.calls.filter((c) => c.method === "signedDownloadUrl");
      expect(signed.map((c) => c.key)).toEqual([doc.storageKey]);
    });

    it("el PDF lleva numero, fecha, inquilino, direccion, periodo, importes al centavo y el pie; no lleva honorarios ni al propietario", async () => {
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const [doc] = await receiptDocs();
      const text = await textOf(doc!.storageKey);
      const address = (
        await rows<{ address: string }>(
          `SELECT p."address" FROM "LeaseContract" c JOIN "Property" p ON p."id" = c."propertyId" WHERE c."id" = $1`,
          [A().contractId],
        )
      )[0]!.address;
      const amount = A().leasePaymentAmount;
      const money = `$ ${Math.floor(amount / 100)
        .toString()
        .replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(amount % 100).padStart(2, "0")}`;
      expect(text).toContain("R 0001-00000001");
      expect(text).toContain(A().lesseePersonName);
      expect(text).toContain(address);
      expect(text).toContain("Inmobiliaria Prueba A S. R. L.");
      expect(text).toContain("CUIT 30-71234567-8");
      expect(text).toContain("Alquiler");
      expect(text).toContain(`Total recibido: ${money}`);
      expect(text).toContain(RECEIPT_LEGEND);
      expect(text).not.toContain(RECEIPT_VOID_MARK);
      // El recibo es del inquilino (D48 O-46).
      expect(text.toLowerCase()).not.toContain("honorario");
      expect(text).not.toContain(A().ownerPersonName);
      // Y nada de B.
      for (const marker of [B().lesseePersonName, B().ownerPersonName])
        expect(text).not.toContain(marker);
    });

    it("la segunda vez no renderiza otra vez: mismo Document, nuevo enlace, y el pedido se audita cada vez", async () => {
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const puts = storage.calls.filter((c) => c.method === "put").length;
      const res = await getAs("adminA", pdfUrl(A().receiptId)).expect(200);
      SignedLinkDtoSchema.parse(res.body.data);
      expect(await receiptDocs()).toHaveLength(1);
      expect(storage.calls.filter((c) => c.method === "put")).toHaveLength(puts);
      const log = await audits();
      expect(log).toHaveLength(2);
      expect(log.map((r) => (r.after as { generated: boolean }).generated)).toEqual([true, false]);
    });

    it("dos pedidos concurrentes: un solo Document, un solo objeto y el documentId fijado una vez", async () => {
      const results = await Promise.all([
        getAs("ownerA", pdfUrl(A().receiptId)),
        getAs("adminA", pdfUrl(A().receiptId)),
        getAs("ownerA", pdfUrl(A().receiptId)),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      const docs = await receiptDocs();
      expect(docs).toHaveLength(1);
      expect(docs[0]!.status).toBe("available");
      expect(storage.calls.filter((c) => c.method === "put")).toHaveLength(1);
      expect((await receiptRow(A().receiptId)).documentId).toBe(docs[0]!.id);
      const keys = results.map((r) => SignedLinkDtoSchema.parse(r.body.data).url);
      expect(new Set(keys).size).toBeGreaterThanOrEqual(1);
      expect(
        (await audits()).filter((r) => (r.after as { generated: boolean }).generated),
      ).toHaveLength(1);
    });

    it("el AuditLog lleva solo IDs y banderas: ni nombre del inquilino, ni direccion, ni clave del objeto, ni la URL", async () => {
      const res = await getAs("adminA", pdfUrl(A().receiptId)).expect(200);
      const [doc] = await receiptDocs();
      const [row] = await audits();
      expect(row).toMatchObject({
        tenantId: A().id,
        userId: w.userId.adminA,
        entity: "Receipt",
        entityId: A().receiptId,
        before: null,
        after: { documentId: doc!.id, voided: false, generated: true },
      });
      const text = JSON.stringify(row);
      for (const secret of [
        A().lesseePersonName,
        "Calle",
        "tenants/",
        "fake-r2",
        res.body.data.url as string,
        "recibo-",
      ]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe("recibo anulado (L17-24, L22)", () => {
    it("sin PDF previo: genera directamente el PDF con ANULADO, el dia de la anulacion en la zona del tenant y fija documentId", async () => {
      await voidReceipt("a", "2026-11-12T01:00:00Z"); // 22:00 del 11/11 en Cordoba
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const docs = await receiptDocs();
      expect(docs).toHaveLength(1);
      expect(docs[0]!.fileName).toBe("recibo-0001-00000001-anulado.pdf");
      expect((await receiptRow(A().receiptId)).documentId).toBe(docs[0]!.id);
      const text = await textOf(docs[0]!.storageKey);
      expect(text).toContain(RECEIPT_VOID_MARK);
      expect(text).toContain("Recibo anulado el 11/11/2026");
      expect(text).toContain("R 0001-00000001");
      expect(text).toContain(RECEIPT_LEGEND);
      const [row] = await audits();
      expect(row!.after).toMatchObject({ voided: true, generated: true });
    });

    it("con el PDF vigente ya guardado: el siguiente pedido devuelve OTRO Document con ANULADO y documentId no cambia", async () => {
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const [original] = await receiptDocs();
      expect(await textOf(original!.storageKey)).not.toContain(RECEIPT_VOID_MARK);

      await voidReceipt();
      const res = await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const docs = await receiptDocs();
      expect(docs).toHaveLength(2);
      const voided = docs.find((d) => d.id !== original!.id)!;
      expect(voided.fileName).toBe("recibo-0001-00000001-anulado.pdf");
      expect(voided).toMatchObject({
        kind: "receipt",
        ownerType: "receipt",
        ownerId: A().receiptId,
        status: "available",
      });
      // `documentId` se fija una sola vez (migracion 066): sigue siendo el original.
      expect((await receiptRow(A().receiptId)).documentId).toBe(original!.id);
      expect(await textOf(voided.storageKey)).toContain(RECEIPT_VOID_MARK);
      // El original no se toca (es un comprobante que se emitio) pero ya no se entrega.
      expect(await textOf(original!.storageKey)).not.toContain(RECEIPT_VOID_MARK);
      expect(SignedLinkDtoSchema.parse(res.body.data).url).toContain("fake-r2.test");
      expect(storage.calls.filter((c) => c.method === "signedDownloadUrl").at(-1)!.key).toBe(
        voided.storageKey,
      );

      // Pedirlo otra vez no genera un tercero.
      await getAs("adminA", pdfUrl(A().receiptId)).expect(200);
      expect(await receiptDocs()).toHaveLength(2);
      expect(storage.calls.filter((c) => c.method === "signedDownloadUrl").at(-1)!.key).toBe(
        voided.storageKey,
      );
    });

    it("dos pedidos concurrentes de un recibo anulado: un solo Document anulado", async () => {
      await voidReceipt();
      const results = await Promise.all([
        getAs("ownerA", pdfUrl(A().receiptId)),
        getAs("adminA", pdfUrl(A().receiptId)),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await receiptDocs()).toHaveLength(1);
    });

    it("la anulacion de A no toca a B", async () => {
      await getAs("ownerB", pdfUrl(B().receiptId)).expect(200);
      const before = await snapshotB();
      await voidReceipt("a");
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      expect(await snapshotB()).toEqual(before);
      expect(before.receipt.voidedAt).toBeNull();
    });
  });

  describe("aislamiento y roles", () => {
    it("el recibo de otro tenant, inexistente o con id malformado: 404, sin Document, sin objeto, sin AuditLog y B sin cambios", async () => {
      const before = await snapshotB();
      for (const id of [B().receiptId, randomUUID(), "no-es-un-uuid"]) {
        const res = await getAs("ownerA", pdfUrl(id)).expect(404);
        expect(res.body.code).toBe("NOT_FOUND");
        expect(JSON.stringify(res.body)).not.toContain("http");
      }
      expect(await receiptDocs()).toEqual([]);
      expect(await audits()).toEqual([]);
      expect(storage.files.size).toBe(0);
      expect(await snapshotB()).toEqual(before);
    });

    it("el usuario de B pide el PDF de B y el de A, nunca el de A: cada tenant genera el suyo con su clave", async () => {
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      await getAs("ownerB", pdfUrl(B().receiptId)).expect(200);
      await getAs("ownerB", pdfUrl(A().receiptId)).expect(404);
      const a = await receiptDocs(A().id);
      const b = await receiptDocs(B().id);
      expect(a).toHaveLength(1);
      expect(b).toHaveLength(1);
      expect(a[0]!.storageKey.startsWith(`tenants/${A().id}/`)).toBe(true);
      expect(b[0]!.storageKey.startsWith(`tenants/${B().id}/`)).toBe(true);
      const textB = await textOf(b[0]!.storageKey);
      expect(textB).toContain(B().lesseePersonName);
      expect(textB).not.toContain(A().lesseePersonName);
    });

    it("sin sesion 401; sin la feature 403 y no guarda nada", async () => {
      await request(app).get(pdfUrl(A().receiptId)).expect(401);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [A().id]);
      const res = await getAs("ownerA", pdfUrl(A().receiptId)).expect(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      expect(await receiptDocs()).toEqual([]);
      expect(storage.files.size).toBe(0);
    });

    it("el agente: 403 sin agentsCanCollect (sin Document ni AuditLog); con el permiso, 200 y queda su userId en el AuditLog", async () => {
      const denied = await getAs("agentA", pdfUrl(A().receiptId)).expect(403);
      expect(denied.body.code).toBe("FORBIDDEN");
      expect(await receiptDocs()).toEqual([]);
      expect(await audits()).toEqual([]);
      await h.migrator.query(
        `UPDATE "ManagementSettings" SET "agentsCanCollect" = true WHERE "tenantId" = $1`,
        [A().id],
      );
      await getAs("agentA", pdfUrl(A().receiptId)).expect(200);
      const [row] = await audits();
      expect(row!.userId).toBe(w.userId.agentA);
      expect(await receiptDocs()).toHaveLength(1);
    });
  });

  describe("el almacen", () => {
    it("si R2 cae: 503 SERVICE_UNAVAILABLE, el recibo queda sin documentId y no hay un Document disponible ni AuditLog; al volver se genera", async () => {
      storage.unavailable = true;
      const res = await getAs("ownerA", pdfUrl(A().receiptId)).expect(503);
      expect(JSON.stringify(res.body)).not.toContain("tenants/");
      expect((await receiptRow(A().receiptId)).documentId).toBeNull();
      expect((await receiptDocs()).filter((d) => d.status === "available")).toEqual([]);
      expect(await audits()).toEqual([]);

      storage.unavailable = false;
      await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      const docs = await receiptDocs();
      // La fila `pending` del intento fallido queda para el barrido (nunca un objeto sin fila).
      expect(docs.filter((d) => d.status === "available")).toHaveLength(1);
      expect(docs.filter((d) => d.status === "pending")).toHaveLength(1);
      expect(storage.files.size).toBe(1);
    });

    it("sin credenciales de R2: 503 STORAGE_NOT_CONFIGURED con su codigo", async () => {
      const unconfigured = h.build({}, undefined, {
        documents: { storage: new NotConfiguredDocumentStorage() },
      });
      const res = await request(unconfigured.app)
        .get(pdfUrl(A().receiptId))
        .set(w.as("ownerA"))
        .expect(503);
      expect(res.body.code).toBe("STORAGE_NOT_CONFIGURED");
      expect((await receiptRow(A().receiptId)).documentId).toBeNull();
    });

    it("el enlace vence a los 300 s del reloj inyectado", async () => {
      const res = await getAs("ownerA", pdfUrl(A().receiptId)).expect(200);
      expect(SignedLinkDtoSchema.parse(res.body.data).expiresAt).toBe("2026-11-11T12:05:00.000Z");
    });
  });
});
