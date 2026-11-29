import { randomUUID } from "node:crypto";
import { SettlementDetailDtoSchema, type SettlementDetailDto } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { FakeEmailSender } from "../../src/integrations/email/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { registerEmailHandlers } from "../../src/worker/handlers/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { insertJob, outboxRows } from "../../test-utils/outbox.js";
import { enableManagement } from "./installments-fixtures.js";
import {
  contractWithIssuedInstallments,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * Email de la liquidacion emitida (`settlement_issued`, GM5-07; L18-10..13, FUN-23). Postgres real con RLS (rol `app`), el almacen FALSO
 * de documentos y el envio FALSO. La liquidacion se emite por la API (el PDF real queda en el almacen) y el worker corre con
 * `runOnce`: se verifica el adjunto byte a byte, el contenido, el reintento idempotente, el reenvio, el propietario sin email, el adjunto
 * que no es PDF (bytes magicos, H7 de la revision de GM3), el aislamiento y que ni el outbox, ni los logs, ni `lastError` lleven datos
 * personales (SEC-30).
 */

const MGMT = "/api/v1/management";
const SETTLEMENTS = `${MGMT}/settlements`;
const FALLBACK = "avisos@smartprop.example.com";
const BASE = "https://app.example.com";
const GARCIA_EMAIL = "garcia.ficticia@example.com";
const GARCIA_NAME = "Zoe Garcia Ñandú Ficticia";
const LOPEZ_EMAIL = "lopez.ficticio@example.com";
const LOPEZ_NAME = "Ramiro Lopez Ficticio";
const PDF_MAGIC = "%PDF-";

type Tenant = "a" | "b";

describe("worker · email de la liquidacion con el PDF adjunto (GM5-07)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let storage: FakeDocumentStorage;
  let app: ReturnType<AuthHarness["build"]>["app"];
  const sender = new FakeEmailSender();
  const logs: unknown[] = [];
  const logger = {
    info: (o: unknown, msg?: string) => logs.push({ o, msg }),
    warn: (o: unknown, msg?: string) => logs.push({ o, msg }),
    error: (o: unknown, msg?: string) => logs.push({ o, msg }),
  };
  const tenantId = (tenant: Tenant): string => h.seed[tenant].id;

  beforeAll(async () => {
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    sender.reset();
    logs.length = 0;
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(
      `UPDATE "Tenant" SET "legalName" = 'Inmobiliaria Prueba A S. R. L.', "cuit" = '30-71234567-8' WHERE "id" = $1`,
      [h.seed.a.id],
    );
    storage = new FakeDocumentStorage(h.clock);
    ({ app } = h.build({}, undefined, { documents: { storage } }));
  });

  // --- ayudas ---------------------------------------------------------------------------------------------------------

  type As = Parameters<InventoryWorld["as"]>[0];
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];

  const run = (tenants: Tenant[] = ["a"]) => {
    const registry = new HandlerRegistry();
    registerEmailHandlers(registry, {
      sequelize: h.sequelize,
      sender,
      logger,
      maxAttempts: 5,
      fallbackFromAddress: FALLBACK,
      confirmationPerTenantPerHour: 60,
      adminAlertRecipients: ["alertas@smartprop.example.com"],
      appBaseUrl: BASE,
      documentStorage: storage,
    });
    return createOutboxRunner({
      sequelize: h.sequelize,
      registry,
      logger,
      jitter: () => 0,
      config: { maxAttempts: 5, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
    }).runOnce(h.clock, { tenantIds: tenants.map(tenantId) });
  };

  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);

  /** Contrato 60/40 con las cuotas emitidas y una caja de terceros; cobra la cuota completa el 2026-09-08. */
  async function coOwnedContract(tenant: Tenant = "a"): Promise<CollectionsContract> {
    const c = await contractWithIssuedInstallments(h, {
      tenant,
      startDate: "2026-09-01",
      endDate: "2028-08-31",
      baseRent: 50_000_000,
      first: "2026-09-01",
      generatedAt: "2026-09-02T15:00:00Z",
      terms: { lateFeeDailyBp: 0, lateFeeDestination: "agency", adminFeeBp: 600 },
      shares: [6_000, 4_000],
    });
    h.clock.set("2026-09-08T15:00:00Z");
    await request(app)
      .post(`${MGMT}/payments`)
      .set(w.as(tenant === "a" ? "ownerA" : "ownerB"))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send({
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        amount: 50_000_000,
        receivedOn: "2026-09-08",
        method: "bank_transfer",
      })
      .expect(201);
    h.clock.set("2026-09-30T15:00:00Z");
    return c;
  }

  const setOwner = (personId: string, name: string, email: string | null) =>
    h.migrator.query(`UPDATE "Person" SET "name" = $2, "emailNorm" = $3 WHERE "id" = $1`, [
      personId,
      name,
      email,
    ]);

  /** Crea y emite la liquidacion del propietario por la API (queda el PDF en el almacen y el job en el outbox si tiene email). */
  async function issueFor(as: As, ownerPersonId: string): Promise<SettlementDetailDto> {
    const draft = SettlementDetailDtoSchema.parse(
      (
        await post(as, SETTLEMENTS, {
          ownerPersonId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(201)
      ).body.data,
    );
    return SettlementDetailDtoSchema.parse(
      (await post(as, `${SETTLEMENTS}/${draft.id}/issue`).expect(200)).body.data,
    );
  }

  /** Los dos copropietarios con email, ambas liquidaciones emitidas. Devuelve la de Garcia (60 %) y la de Lopez (40 %). */
  async function issuedCoOwners() {
    const c = await coOwnedContract();
    const [garciaId, lopezId] = c.contract.ownerIds as [string, string];
    await setOwner(garciaId, GARCIA_NAME, GARCIA_EMAIL);
    await setOwner(lopezId, LOPEZ_NAME, LOPEZ_EMAIL);
    const garcia = await issueFor("ownerA", garciaId);
    const lopez = await issueFor("ownerA", lopezId);
    return { c, garcia, lopez, garciaId, lopezId };
  }

  const emailJobs = (settlementId?: string) =>
    outboxRows(
      h.migrator,
      `"type" = 'email' AND "payload"->>'template' = 'settlement_issued'${
        settlementId ? ` AND "payload"->>'settlementId' = '${settlementId}'` : ""
      }`,
    );

  const pdfOf = async (settlementId: string): Promise<Buffer> => {
    const doc = (
      await rows<{ storageKey: string }>(
        `SELECT "storageKey" FROM "Document" WHERE "ownerType" = 'owner_settlement' AND "ownerId" = $1 AND "status" = 'available'
          ORDER BY "createdAt", "id" LIMIT 1`,
        [settlementId],
      )
    )[0]!;
    return storage.files.get(doc.storageKey)!.body;
  };

  const emailedAt = async (settlementId: string): Promise<Date | null> =>
    (
      await rows<{ at: Date | null }>(
        `SELECT "emailedAt" AS "at" FROM "OwnerSettlement" WHERE "id" = $1`,
        [settlementId],
      )
    )[0]!.at;

  const everythingLogged = () => JSON.stringify(logs);

  // =====================================================================================================================
  describe("L18-10 · emision con el email del propietario", () => {
    it("el job del outbox solo lleva el id; el worker envia el email con el PDF adjunto, byte a byte", async () => {
      const { garcia, lopez } = await issuedCoOwners();
      const jobs = await emailJobs();
      expect(jobs).toHaveLength(2);
      // Outbox solo con ids: ni email, ni nombre, ni montos.
      const raw = JSON.stringify(
        await rows(`SELECT "payload", "idempotencyKey" FROM "OutboxJob" WHERE "type" = 'email'`),
      );
      for (const secret of [GARCIA_EMAIL, GARCIA_NAME, LOPEZ_EMAIL, "Ñandú"]) {
        expect(raw).not.toContain(secret);
      }

      await run();

      const mails = sender.to(GARCIA_EMAIL);
      expect(mails).toHaveLength(1);
      const mail = mails[0]!;
      expect(mail.to).toEqual([GARCIA_EMAIL]);
      expect(mail.subject).toBe(`Liquidación N° ${String(garcia.number)}`);
      expect(mail.text).toContain("Hola, Zoe Garcia Ñandú Ficticia:");
      expect(mail.text).toContain("Neto a transferir: $ 282.000,00");
      expect(mail.text).toContain("Fecha de corte: 30/09/2026");
      expect(mail.text).toContain(`Adjunto: liquidacion-${String(garcia.number)}.pdf`);
      expect(mail.html).toContain("282.000,00");
      // Desde el remitente de respaldo con el nombre de la inmobiliaria (el tenant de prueba no tiene dominio verificado).
      expect(mail.from.address).toBe(FALLBACK);

      // El adjunto es EXACTAMENTE el PDF guardado de esa liquidacion: empieza con %PDF-, mismo largo y mismos bytes.
      expect(mail.attachments).toHaveLength(1);
      const attachment = mail.attachments![0]!;
      expect(attachment.filename).toBe(`liquidacion-${String(garcia.number)}.pdf`);
      expect(attachment.contentType).toBe("application/pdf");
      expect(attachment.content.subarray(0, 5).toString("latin1")).toBe(PDF_MAGIC);
      expect(attachment.content.equals(await pdfOf(garcia.id))).toBe(true);
      expect(attachment.content.equals(await pdfOf(lopez.id))).toBe(false);

      // `emailedAt` registra cuando salio y los dos jobs terminaron.
      expect(await emailedAt(garcia.id)).toEqual(h.clock.now());
      expect(await emailedAt(lopez.id)).toEqual(h.clock.now());
      expect((await emailJobs()).map((j) => j.status)).toEqual(["done", "done"]);
    });

    it("cada propietario recibe solo lo suyo: nada de honorarios, nombres ni importes del otro copropietario", async () => {
      await issuedCoOwners();
      await run();
      const garcia = sender.to(GARCIA_EMAIL)[0]!;
      const lopez = sender.to(LOPEZ_EMAIL)[0]!;
      expect(garcia.text).toContain("$ 282.000,00");
      expect(lopez.text).toContain("$ 188.000,00");
      // Lo del otro no aparece, ni en el texto ni en el HTML (neto, bruto ni honorarios de 6 %: $ 18.000,00 y $ 12.000,00).
      for (const part of [garcia.text, garcia.html ?? ""]) {
        for (const other of [LOPEZ_NAME, LOPEZ_EMAIL, "188.000,00", "200.000,00", "12.000,00"]) {
          expect(part).not.toContain(other);
        }
        // Ni siquiera los suyos: el detalle va en el PDF.
        expect(part).not.toContain("18.000,00");
      }
      for (const part of [lopez.text, lopez.html ?? ""]) {
        for (const other of [GARCIA_NAME, GARCIA_EMAIL, "282.000,00", "300.000,00", "18.000,00"]) {
          expect(part).not.toContain(other);
        }
      }
    });

    it("no manda nada a otros destinatarios ni a la inmobiliaria: un email por propietario", async () => {
      await issuedCoOwners();
      await run();
      expect(sender.sent.map((m) => m.to.join(","))).toEqual(
        expect.arrayContaining([GARCIA_EMAIL, LOPEZ_EMAIL]),
      );
      expect(sender.sent).toHaveLength(2);
    });
  });

  // =====================================================================================================================
  describe("L18-12 · falla el proveedor y reintento idempotente", () => {
    it("el proveedor caido: el job se reintenta con espera creciente, la liquidacion no cambia y sale un solo email", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      const before = await rows(
        `SELECT "status", "number", "netAmount"::text AS "net" FROM "OwnerSettlement" WHERE "id" = $1`,
        [garcia.id],
      );

      sender.failNext = 1;
      await run();
      expect(sender.sent).toHaveLength(0);
      const [failed] = await emailJobs(garcia.id);
      expect(failed!.status).toBe("pending");
      expect(failed!.attempts).toBe(1);
      expect(await emailedAt(garcia.id)).toBeNull();
      expect(
        await rows(
          `SELECT "status", "number", "netAmount"::text AS "net" FROM "OwnerSettlement" WHERE "id" = $1`,
          [garcia.id],
        ),
      ).toEqual(before);

      h.clock.advance(120_000);
      await run();
      expect(sender.to(GARCIA_EMAIL)).toHaveLength(1);
      expect((await emailJobs(garcia.id))[0]!.status).toBe("done");
    });

    it("un reintento con la misma clave no duplica el email aunque el proceso caiga despues de enviar", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      await run();
      expect(sender.sent).toHaveLength(1);
      const [job] = await emailJobs(garcia.id);
      // Una clave con prefijo del tenant (BUG-GM312-1) que el reintento reutiliza.
      expect(job!.idempotencyKey).toBe(`${tenantId("a")}:settlement:${garcia.id}:email`);

      // El job vuelve a quedar pendiente (como tras una caida antes de marcarlo `done`): el envio con la misma clave no sale otra vez.
      await h.migrator.query(
        `UPDATE "OutboxJob" SET "status" = 'pending', "nextRunAt" = $2 WHERE "id" = $1`,
        [job!.id, new Date(h.clock.now().getTime() - 1_000)],
      );
      await run();
      expect(sender.attempts).toBe(2);
      expect(sender.sent).toHaveLength(1);
      expect((await emailJobs(garcia.id))[0]!.status).toBe("done");
    });
  });

  // =====================================================================================================================
  describe("L18-13 · reenviar el email", () => {
    it("el reenvio es otro job con otra clave: sale otro email con el mismo PDF", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      await run();
      expect(sender.sent).toHaveLength(1);

      await post("adminA", `${SETTLEMENTS}/${garcia.id}/resend-email`).expect(202);
      const jobs = await emailJobs(garcia.id);
      expect(jobs).toHaveLength(2);
      expect(new Set(jobs.map((j) => j.idempotencyKey)).size).toBe(2);
      expect(jobs.map((j) => j.status).sort()).toEqual(["done", "pending"]);

      h.clock.advance(5_000);
      await run();
      const mails = sender.to(GARCIA_EMAIL);
      expect(mails).toHaveLength(2);
      expect(mails[1]!.attachments![0]!.content.equals(mails[0]!.attachments![0]!.content)).toBe(
        true,
      );
      expect(mails[1]!.idempotencyKey).not.toBe(mails[0]!.idempotencyKey);
      expect((await emailJobs(garcia.id)).map((j) => j.status)).toEqual(["done", "done"]);
    });

    it("tambien se reenvia una liquidacion pagada", async () => {
      const { c, garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob"`);
      await request(app)
        .post(`${SETTLEMENTS}/${garcia.id}/pay`)
        .set(w.as("ownerA"))
        .set("Idempotency-Key", `key-${randomUUID()}`)
        .send({ cashAccountId: c.cashId, paidOn: "2026-09-30", reference: "TRF 0001" })
        .expect(200);
      await post("ownerA", `${SETTLEMENTS}/${garcia.id}/resend-email`).expect(202);
      await run();
      expect(sender.to(GARCIA_EMAIL)).toHaveLength(1);
      expect(sender.to(GARCIA_EMAIL)[0]!.attachments).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("L18-11 · propietario sin email (O-60)", () => {
    it("el job no envia, termina sin reintentos y no deja datos personales en el log ni en el error", async () => {
      const { garcia, garciaId } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      // El propietario pierde su email entre la emision y el envio.
      await setOwner(garciaId, GARCIA_NAME, null);
      await run();

      expect(sender.sent).toHaveLength(0);
      const [job] = await emailJobs(garcia.id);
      expect(job!.status).toBe("done");
      expect(job!.lastError).toBeNull();
      expect(await emailedAt(garcia.id)).toBeNull();
      const logged = everythingLogged();
      expect(logged).toContain("el propietario no tiene email");
      for (const secret of [GARCIA_NAME, GARCIA_EMAIL, "Ñandú"])
        expect(logged).not.toContain(secret);
    });

    it("un propietario anonimizado tampoco recibe el email", async () => {
      const { garcia, garciaId } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      await h.migrator.query(`UPDATE "Person" SET "emailNorm" = NULL WHERE "id" = $1`, [garciaId]);
      await run();
      expect(sender.sent).toHaveLength(0);
      expect((await emailJobs(garcia.id))[0]!.status).toBe("done");
    });
  });

  // =====================================================================================================================
  describe("H7 · el adjunto se verifica por sus bytes magicos", () => {
    const corrupt = async (settlementId: string, body: Buffer): Promise<void> => {
      const doc = (
        await rows<{ storageKey: string }>(
          `SELECT "storageKey" FROM "Document" WHERE "ownerType" = 'owner_settlement' AND "ownerId" = $1`,
          [settlementId],
        )
      )[0]!;
      // El registro sigue diciendo `application/pdf` y `.pdf`: lo que cambia es el CONTENIDO.
      storage.files.set(doc.storageKey, { body, contentType: "application/pdf" });
    };

    it.each([
      ["un ejecutable", Buffer.from("MZ\x90\x00\x03 programa.exe contenido ficticio", "latin1")],
      ["un JPEG", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])],
      ["un HTML", Buffer.from("<html><script>alert(1)</script></html>")],
      ["un PDF con prefijo", Buffer.from(" %PDF-1.7\n%contenido")],
      ["un archivo vacio", Buffer.alloc(0)],
      ["menos de cinco bytes", Buffer.from("%PDF")],
    ])(
      "%s con nombre .pdf y tipo application/pdf: el job falla sin enviar y sin datos personales",
      async (_label, body) => {
        const { garcia } = await issuedCoOwners();
        await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
          garcia.id,
        ]);
        await corrupt(garcia.id, body);
        await run();

        expect(sender.attempts).toBe(0);
        expect(sender.sent).toHaveLength(0);
        const [job] = await emailJobs(garcia.id);
        expect(job!.status).toBe("pending");
        expect(job!.attempts).toBe(1);
        expect(job!.lastError).toContain("no es un PDF");
        expect(await emailedAt(garcia.id)).toBeNull();
        const leaked = JSON.stringify([logs, job]);
        for (const secret of [
          GARCIA_EMAIL,
          GARCIA_NAME,
          "Ñandú",
          "tenants/",
          "alert(1)",
          "programa",
        ]) {
          expect(leaked).not.toContain(secret);
        }
      },
    );

    it("un contenido que empieza con %PDF- se adjunta aunque el registro tenga otro nombre", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      await h.migrator.query(
        `UPDATE "Document" SET "fileName" = 'cualquier-cosa.exe' WHERE "ownerId" = $1`,
        [garcia.id],
      );
      await run();
      const [mail] = sender.to(GARCIA_EMAIL);
      // El nombre del adjunto sale del numero de la liquidacion, nunca del registro.
      expect(mail!.attachments![0]!.filename).toBe(`liquidacion-${String(garcia.number)}.pdf`);
    });

    it("el almacen caido o sin el objeto: falla con un mensaje fijo y se recupera al volver", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      storage.unavailable = true;
      await run();
      expect(sender.sent).toHaveLength(0);
      const [job] = await emailJobs(garcia.id);
      expect(job!.status).toBe("pending");
      expect(job!.lastError).toContain("no se pudo leer el PDF");
      expect(JSON.stringify([logs, job])).not.toContain("tenants/");

      storage.unavailable = false;
      h.clock.advance(120_000);
      await run();
      expect(sender.to(GARCIA_EMAIL)).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("estados de la liquidacion al enviar", () => {
    it("una liquidacion anulada despues de encolar no se envia", async () => {
      const { garcia } = await issuedCoOwners();
      await h.migrator.query(`DELETE FROM "OutboxJob" WHERE "payload"->>'settlementId' <> $1`, [
        garcia.id,
      ]);
      await post("ownerA", `${SETTLEMENTS}/${garcia.id}/void`).expect(200);
      await run();
      expect(sender.sent).toHaveLength(0);
      expect((await emailJobs(garcia.id))[0]!.status).toBe("done");
      expect(await emailedAt(garcia.id)).toBeNull();
    });

    it("una liquidacion inexistente falla sin enviar", async () => {
      await insertJob(h.migrator, {
        tenantId: tenantId("a"),
        key: `${tenantId("a")}:settlement:${randomUUID()}:email`,
        nextRunAt: new Date(h.clock.now().getTime() - 1_000),
        payload: { template: "settlement_issued", settlementId: randomUUID() },
      });
      await run();
      expect(sender.sent).toHaveLength(0);
      expect((await emailJobs())[0]!.lastError).toContain("liquidacion inexistente");
    });

    it("un payload con datos de mas (email, nombre) se rechaza y no envia", async () => {
      await insertJob(h.migrator, {
        tenantId: tenantId("a"),
        key: `${tenantId("a")}:settlement:${randomUUID()}:email`,
        nextRunAt: new Date(h.clock.now().getTime() - 1_000),
        payload: {
          template: "settlement_issued",
          settlementId: randomUUID(),
          email: GARCIA_EMAIL,
        },
      });
      await run();
      expect(sender.sent).toHaveLength(0);
      expect(JSON.stringify(logs)).not.toContain(GARCIA_EMAIL);
    });
  });

  // =====================================================================================================================
  describe("aislamiento entre tenants (SEC-09 / SEC-12)", () => {
    it("el job de A con el id de una liquidacion de B no envia ni cambia nada de B", async () => {
      // Tenant A: un propietario; tenant B: otro, con liquidacion emitida y email.
      const cB = await coOwnedContract("b");
      const [ownerB] = cB.contract.ownerIds as [string, string];
      await setOwner(ownerB, "Propietario Bravo Ficticio", "bravo.ficticio@example.com");
      const settlementB = await issueFor("ownerB", ownerB);
      await h.migrator.query(`DELETE FROM "OutboxJob"`);

      const before = await snapshotTenant(h.migrator, tenantId("b"));
      const emailedBefore = await emailedAt(settlementB.id);
      // El job es de A pero apunta a la liquidacion de B.
      await insertJob(h.migrator, {
        tenantId: tenantId("a"),
        key: `${tenantId("a")}:settlement:${settlementB.id}:email`,
        nextRunAt: new Date(h.clock.now().getTime() - 1_000),
        payload: { template: "settlement_issued", settlementId: settlementB.id },
      });
      await run(["a"]);

      expect(sender.sent).toHaveLength(0);
      const [job] = await emailJobs();
      expect(job!.status).toBe("pending");
      expect(job!.lastError).toContain("liquidacion inexistente");
      expect(JSON.stringify(logs)).not.toContain("bravo.ficticio@example.com");
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, tenantId("b")))).toEqual([]);
      expect(await emailedAt(settlementB.id)).toEqual(emailedBefore);
    });

    it("con liquidaciones emitidas en A y en B, correr el worker para A no toca el job ni la liquidacion de B", async () => {
      const { garcia } = await issuedCoOwners();
      const cB = await coOwnedContract("b");
      const [ownerB] = cB.contract.ownerIds as [string, string];
      await setOwner(ownerB, "Propietario Bravo Ficticio", "bravo.ficticio@example.com");
      const settlementB = await issueFor("ownerB", ownerB);
      const jobBBefore = await outboxRows(h.migrator, `"tenantId" = '${tenantId("b")}'`);
      const snapshotB = await snapshotTenant(h.migrator, tenantId("b"));

      await run(["a"]);

      expect(sender.to(GARCIA_EMAIL)).toHaveLength(1);
      expect(sender.to("bravo.ficticio@example.com")).toHaveLength(0);
      expect(await outboxRows(h.migrator, `"tenantId" = '${tenantId("b")}'`)).toEqual(jobBBefore);
      expect(diffSnapshots(snapshotB, await snapshotTenant(h.migrator, tenantId("b")))).toEqual([]);
      expect(await emailedAt(settlementB.id)).toBeNull();
      expect(await emailedAt(garcia.id)).not.toBeNull();

      // Y al reves: ahora corre B y envia solo lo de B.
      await run(["b"]);
      expect(sender.to("bravo.ficticio@example.com")).toHaveLength(1);
      expect(sender.to(GARCIA_EMAIL)).toHaveLength(1);
    });
  });

  it("los logs de todo el flujo no llevan emails, nombres ni claves de objetos (SEC-30)", async () => {
    const { garcia } = await issuedCoOwners();
    await run();
    await post("adminA", `${SETTLEMENTS}/${garcia.id}/resend-email`).expect(202);
    h.clock.advance(5_000);
    await run();
    const logged = everythingLogged();
    for (const secret of [
      GARCIA_EMAIL,
      LOPEZ_EMAIL,
      GARCIA_NAME,
      LOPEZ_NAME,
      "tenants/",
      "Ñandú",
    ]) {
      expect(logged).not.toContain(secret);
    }
    expect(logged).toContain("email de liquidacion enviado");
  });
});
