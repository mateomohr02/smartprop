import { randomUUID } from "node:crypto";
import {
  alertsDigestIdempotencyKey,
  rentAdjustmentNoticeIdempotencyKey,
  type LocalDay,
} from "@smartprop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeEmailSender } from "../../src/integrations/email/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { registerEmailHandlers } from "../../src/worker/handlers/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { seedDraftContract } from "../../test-utils/management-fixtures.js";
import { insertJob, outboxRows } from "../../test-utils/outbox.js";

type Tenant = "a" | "b";

const FALLBACK = "avisos@smartprop.example.com";
const BASE = "https://app.example.com";
const LESSEE_EMAIL = "inquilina.ficticia@example.com";
const LESSEE_NAME = "Zulema Quispe Ficticia";
const RED = "#B5121B";
/** Dia local (Cordoba) en el que se arman los resumenes de las pruebas. */
const DAY = "2026-11-27" as LocalDay;

/**
 * Emails de gestion (GM3-07): `rent_adjustment_notice` (L16-18/19) y `alerts_digest` (L21-12/13). Postgres real con RLS (rol `app`) y
 * el envio FALSO. Cubre contenido, tema, remitente, idempotencia, aislamiento entre tenants y que ni el outbox ni los logs lleven
 * datos personales (SEC-30).
 */
describe("worker · emails de gestion (GM3-07)", () => {
  let h: AuthHarness;
  const sender = new FakeEmailSender();
  const logs: unknown[] = [];
  const logger = {
    info: (o: unknown) => logs.push(o),
    warn: (o: unknown) => logs.push(o),
    error: (o: unknown) => logs.push(o),
  };
  const tenantId = (tenant: Tenant): string => h.seed[tenant].id;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  beforeEach(async () => {
    await h.reset();
    sender.reset();
    logs.length = 0;
    // La siembra del arnes trae alertas y ajustes de ejemplo: las pruebas cuentan solo lo que siembran.
    await h.migrator.query(`DELETE FROM "OutboxJob"`);
    await h.migrator.query(`DELETE FROM "Alert"`);
    await h.migrator.query(`DELETE FROM "ManagementSettings"`);
  });
  afterAll(async () => {
    await h?.close();
  });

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
    });
    return createOutboxRunner({
      sequelize: h.sequelize,
      registry,
      logger,
      jitter: () => 0,
      config: { maxAttempts: 5, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
    }).runOnce(h.clock, { tenantIds: tenants.map(tenantId) });
  };

  const enqueue = (tenant: Tenant, key: string, payload: Record<string, unknown>) =>
    insertJob(h.migrator, {
      tenantId: tenantId(tenant),
      key,
      nextRunAt: new Date(h.clock.now().getTime() - 1_000),
      payload,
    });

  const jobStatus = async (): Promise<string[]> =>
    (await outboxRows(h.migrator)).map((row) => row.status);

  const html = (mail: { html?: string | undefined }): string => {
    expect(mail.html, "el email lleva parte HTML").toBeTypeOf("string");
    return mail.html!;
  };

  // -------------------------------------------------------------------------------------------------------------------------
  // rent_adjustment_notice
  // -------------------------------------------------------------------------------------------------------------------------

  interface AdjustmentOptions {
    email?: string | null;
    notify?: boolean;
    status?: "applied" | "skipped";
    source?: "index" | "manual";
  }

  /** Contrato + inquilino + ajuste del tenant (siembra como `migrator`). Devuelve el id del ajuste. */
  async function seedAdjustment(tenant: Tenant, options: AdjustmentOptions = {}): Promise<string> {
    const { email = LESSEE_EMAIL, notify = true, status = "applied", source = "index" } = options;
    const contractId = await seedDraftContract(h.migrator, tenantId(tenant));
    await h.migrator.query(
      `UPDATE "Person" SET "name" = $2, "emailNorm" = $3
        WHERE "id" = (SELECT "lesseeId" FROM "LeaseContract" WHERE "id" = $1)`,
      [contractId, LESSEE_NAME, email],
    );
    await h.migrator.query(
      `UPDATE "LeaseContract" SET "notifyLesseeOfAdjustments" = $2 WHERE "id" = $1`,
      [contractId, notify],
    );
    const manual = source === "manual";
    const { rows } = await h.migrator.query<{ id: string }>(
      `INSERT INTO "RentAdjustment"
         ("tenantId","contractId","effectivePeriod","status","source","previousAmount","newAmount",
          "startIndexDate","startIndexE6","endIndexDate","endIndexE6","note","skipReason")
       VALUES ($1,$2,'2026-12-01',$3,$4,100000,106118,'2025-12-01',$5,'2026-09-01',$6,$7,$8) RETURNING "id"`,
      [
        tenantId(tenant),
        contractId,
        status,
        source,
        manual ? null : 100_000_000,
        manual ? null : 106_118_000,
        manual ? "Acuerdo escalonado" : null,
        status === "skipped" ? "agreed_no_adjustment" : null,
      ],
    );
    return rows[0]!.id;
  }

  const noticeJob = (tenant: Tenant, adjustmentId: string) =>
    enqueue(tenant, rentAdjustmentNoticeIdempotencyKey(adjustmentId), {
      template: "rent_adjustment_notice",
      adjustmentId,
    });

  const noticeSentAt = async (adjustmentId: string): Promise<Date | null> =>
    (
      await h.migrator.query<{ at: Date | null }>(
        `SELECT "noticeSentAt" AS "at" FROM "RentAdjustment" WHERE "id" = $1`,
        [adjustmentId],
      )
    ).rows[0]!.at;

  /** Edita el color primario del sitio publicado del tenant (siembra). */
  async function setPrimary(tenant: Tenant, primary: string): Promise<void> {
    const { rows } = await h.migrator.query<{ publishedConfig: { theme: { colors: object } } }>(
      `SELECT "publishedConfig" FROM "TenantSite" WHERE "tenantId" = $1`,
      [tenantId(tenant)],
    );
    const config = rows[0]!.publishedConfig;
    Object.assign(config.theme.colors, { primary, onPrimary: "#FFFFFF" });
    await h.migrator.query(
      `UPDATE "TenantSite" SET "publishedConfig" = $2::jsonb WHERE "tenantId" = $1`,
      [tenantId(tenant), JSON.stringify(config)],
    );
  }

  /** Fija el remitente propio del tenant como el backoffice (superadmin). */
  async function setTenantSender(tenant: Tenant, status: "verified" | "unverified") {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(
        `UPDATE "Tenant" SET "emailFromAddress" = $2, "emailFromName" = $3, "emailReplyTo" = $4,
                "emailDomainStatus" = $5 WHERE "id" = $1`,
        [
          tenantId(tenant),
          `avisos@${h.seed[tenant].domain}`,
          `Inmobiliaria ${tenant.toUpperCase()}`,
          `hola@${h.seed[tenant].domain}`,
          status,
        ],
      );
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  describe("aviso de ajuste al inquilino (L16-18, L16-19)", () => {
    it("L16-18 · con email: lleva el alquiler anterior, el nuevo, desde cuando, el indice y el factor, con el tema del tenant", async () => {
      await setPrimary("a", RED);
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();

      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.sent).toHaveLength(1);
      const mail = sender.sent[0]!;
      expect(mail.to).toEqual([LESSEE_EMAIL]);
      expect(mail.subject).toBe("Actualización de tu alquiler");
      for (const body of [mail.text, html(mail)]) {
        expect(body).toContain("$ 1.000,00");
        expect(body).toContain("$ 1.061,18");
        expect(body).toContain("diciembre de 2026");
        expect(body).toContain("ICL");
        expect(body).toContain("1,06118");
      }
      expect(mail.text).toContain(`Hola, ${LESSEE_NAME}:`);
      // Tema: el color de A en el encabezado y el nombre del sitio de A, nunca los de B.
      expect(html(mail)).toContain(`bgcolor="${RED}"`);
      expect(html(mail)).toContain("Inmobiliaria A de prueba");
      expect(html(mail)).not.toContain("Inmobiliaria B de prueba");
      // Sin direccion del inmueble ni CBU.
      expect(mail.text).not.toContain("Calle falsa");
      expect(await noticeSentAt(adjustmentId)).toEqual(h.clock.now());
    });

    it("el remitente es el de respaldo con el nombre de la inmobiliaria mientras su dominio no esta verificado", async () => {
      await setTenantSender("a", "unverified");
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();
      const mail = sender.sent[0]!;
      expect(mail.from.address).toBe(FALLBACK);
      expect(mail.from.name).toBe("Inmobiliaria A");
      expect(mail.replyTo).toBe(`hola@${h.seed.a.domain}`);
    });

    it("con el dominio verificado sale del dominio de la inmobiliaria; si el proveedor lo rechaza, cae al respaldo", async () => {
      await setTenantSender("a", "verified");
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();
      expect(sender.sent[0]!.from.address).toBe(`avisos@${h.seed.a.domain}`);

      sender.reset();
      await h.migrator.query(`DELETE FROM "OutboxJob"`);
      const second = await seedAdjustment("a");
      sender.rejectWhen = (message) => message.from.address !== FALLBACK;
      await noticeJob("a", second);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]!.from.address).toBe(FALLBACK);
    });

    it("monto manual: dice que es un monto acordado y no inventa indice ni factor", async () => {
      const adjustmentId = await seedAdjustment("a", { source: "manual" });
      await noticeJob("a", adjustmentId);
      await run();
      const mail = sender.sent[0]!;
      expect(mail.text).toContain("Monto acordado con la inmobiliaria");
      expect(mail.text).not.toContain("Factor de actualización");
      expect(mail.text).not.toContain("ICL");
    });

    it("idempotente: un reintento no reenvia ni vuelve a marcar", async () => {
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();
      const markedAt = await noticeSentAt(adjustmentId);
      expect(markedAt).not.toBeNull();

      // El job vuelve a quedar pendiente (p. ej. el proceso cayo antes de cerrarlo): ya esta marcado, no envia nada.
      await h.migrator.query(`UPDATE "OutboxJob" SET "status" = 'pending', "nextRunAt" = $1`, [
        new Date(h.clock.now().getTime() - 1_000),
      ]);
      h.clock.advance(60_000);
      await run();
      expect(sender.attempts).toBe(1);
      expect(sender.sent).toHaveLength(1);
      expect(await noticeSentAt(adjustmentId)).toEqual(markedAt);
      expect(await jobStatus()).toEqual(["done"]);
    });

    it("si el proceso cae entre el envio y la marca, el reintento reenvia con la misma clave y el proveedor no duplica", async () => {
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();
      // Se simula la caida: el envio ocurrio pero la marca no quedo.
      await h.migrator.query(`UPDATE "RentAdjustment" SET "noticeSentAt" = NULL WHERE "id" = $1`, [
        adjustmentId,
      ]);
      await h.migrator.query(`UPDATE "OutboxJob" SET "status" = 'pending', "nextRunAt" = $1`, [
        new Date(h.clock.now().getTime() - 1_000),
      ]);
      await run();
      expect(sender.attempts).toBe(2);
      expect(sender.sent).toHaveLength(1);
      expect(await noticeSentAt(adjustmentId)).not.toBeNull();
    });

    it("un fallo del proveedor reintenta el job y no marca el aviso", async () => {
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      sender.alwaysFail = true;
      await run();
      expect(await jobStatus()).toEqual(["pending"]);
      expect(await noticeSentAt(adjustmentId)).toBeNull();
      sender.alwaysFail = false;
      h.clock.advance(120_000);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.sent).toHaveLength(1);
      expect(await noticeSentAt(adjustmentId)).not.toBeNull();
    });

    it("L16-19 · inquilino sin email: el job termina sin enviar y sin marcar", async () => {
      const adjustmentId = await seedAdjustment("a", { email: null });
      await noticeJob("a", adjustmentId);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
      expect(await noticeSentAt(adjustmentId)).toBeNull();
    });

    it("L16-19 · inquilino anonimizado: no se le escribe", async () => {
      const adjustmentId = await seedAdjustment("a");
      await h.migrator.query(
        `UPDATE "Person" SET "anonymizedAt" = now(), "emailNorm" = NULL, "name" = 'Persona anonimizada'
          WHERE "id" = (SELECT "lesseeId" FROM "LeaseContract" lc JOIN "RentAdjustment" ra ON ra."contractId" = lc."id" WHERE ra."id" = $1)`,
        [adjustmentId],
      );
      await noticeJob("a", adjustmentId);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
    });

    it("L16-19 · aviso desactivado en el contrato: no envia", async () => {
      const adjustmentId = await seedAdjustment("a", { notify: false });
      await noticeJob("a", adjustmentId);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
      expect(await noticeSentAt(adjustmentId)).toBeNull();
    });

    it("un ajuste que ya no esta aplicado no avisa", async () => {
      const adjustmentId = await seedAdjustment("a", { status: "skipped" });
      await noticeJob("a", adjustmentId);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
    });

    it("aislamiento: un job de B con el id de un ajuste de A falla, no envia y no toca a A", async () => {
      const adjustmentA = await seedAdjustment("a");
      await enqueue("b", "adjustment:cross-tenant:notice", {
        template: "rent_adjustment_notice",
        adjustmentId: adjustmentA,
      });
      await run(["b"]);
      expect(await jobStatus()).toEqual(["pending"]);
      expect(sender.attempts).toBe(0);
      expect(await noticeSentAt(adjustmentA)).toBeNull();
    });

    it("un payload con una clave de mas (p. ej. un email) se rechaza: el handler de gestion no lo toma", async () => {
      const adjustmentId = await seedAdjustment("a");
      await enqueue("a", `adjustment:${adjustmentId}:notice`, {
        template: "rent_adjustment_notice",
        adjustmentId,
        email: LESSEE_EMAIL,
      });
      await run();
      expect(sender.attempts).toBe(0);
    });

    it("SEC-30 · el outbox solo guarda ids y la etiqueta; los logs no llevan email, nombre ni montos", async () => {
      const adjustmentId = await seedAdjustment("a");
      await noticeJob("a", adjustmentId);
      await run();
      const payload = (
        await h.migrator.query<{ payload: object; key: string }>(
          `SELECT "payload", "idempotencyKey" AS "key" FROM "OutboxJob"`,
        )
      ).rows[0]!;
      expect(payload.payload).toEqual({ template: "rent_adjustment_notice", adjustmentId });
      const everything = JSON.stringify([payload, logs]);
      for (const secret of [LESSEE_EMAIL, LESSEE_NAME, "Quispe", "1.061", "106118", "1,06118"]) {
        expect(everything).not.toContain(secret);
      }
    });
  });

  // -------------------------------------------------------------------------------------------------------------------------
  // alerts_digest
  // -------------------------------------------------------------------------------------------------------------------------

  /** Muestras validas de `Alert.data` por tipo (el CHECK de la tabla exige las claves exactas). */
  const DATA: Record<string, Record<string, unknown>> = {
    overdue: { daysOverdue: 3, amount: 1000, currency: "ARS" },
    adjustment_proposed: { effectivePeriod: "2026-12-01", daysToPeriod: 12, daysProposed: 2 },
    contract_ending: { endDate: "2027-01-01", daysToEnd: 20 },
  };

  async function seedAlert(
    tenant: Tenant,
    type: keyof typeof DATA,
    severity: "info" | "warning" | "critical",
    extra: { status?: string; createdAt?: string; personId?: string | null } = {},
  ): Promise<void> {
    await h.migrator.query(
      `INSERT INTO "Alert" ("tenantId","type","severity","status","personId","dedupeKey","data","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$8)`,
      [
        tenantId(tenant),
        type,
        severity,
        extra.status ?? "open",
        extra.personId ?? null,
        `${type}:${randomUUID()}`,
        JSON.stringify(DATA[type]),
        extra.createdAt ?? "2026-11-20T15:00:00Z",
      ],
    );
  }

  // Con el prefijo del tenant, como lo guarda `enqueue` de verdad (BUG-GM312-1: sin el prefijo la prueba no lo detectaba).
  const digestJob = (tenant: Tenant, day: LocalDay = DAY) =>
    enqueue(tenant, `${tenantId(tenant)}:${alertsDigestIdempotencyKey(tenantId(tenant), day)}`, {
      template: "alerts_digest",
    });

  /** La persona del contrato: su nombre NO puede aparecer en el resumen. */
  async function seedNamedPerson(tenant: Tenant): Promise<string> {
    const contractId = await seedDraftContract(h.migrator, tenantId(tenant));
    await h.migrator.query(
      `UPDATE "Person" SET "name" = $2, "emailNorm" = $3
        WHERE "id" = (SELECT "lesseeId" FROM "LeaseContract" WHERE "id" = $1)`,
      [contractId, LESSEE_NAME, LESSEE_EMAIL],
    );
    return (
      await h.migrator.query<{ id: string }>(
        `SELECT "lesseeId" AS "id" FROM "LeaseContract" WHERE "id" = $1`,
        [contractId],
      )
    ).rows[0]!.id;
  }

  describe("resumen diario de alertas (L21-12, L21-13)", () => {
    it("L21-12 · llega al dueño y a los admin activos con conteos y el enlace, sin nombres ni montos", async () => {
      await h.migrator.query(`UPDATE "User" SET "role" = 'admin' WHERE "id" = $1`, [
        h.seed.a.agentId,
      ]);
      const personId = await seedNamedPerson("a");
      await seedAlert("a", "overdue", "critical", { personId });
      await seedAlert("a", "overdue", "warning", { personId });
      await seedAlert("a", "adjustment_proposed", "info");
      await seedAlert("a", "contract_ending", "warning", { status: "resolved" });
      await seedAlert("a", "contract_ending", "warning", { status: "dismissed" });
      await digestJob("a");
      await run();

      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.sent.map((mail) => mail.to[0]).sort()).toEqual(
        [h.seed.a.ownerEmail, h.seed.a.agentEmail].sort(),
      );
      const mail = sender.sent[0]!;
      expect(mail.subject).toBe("Resumen diario de alertas de gestión");
      for (const body of [mail.text, html(mail)]) {
        expect(body).toContain("Tenés 3 alertas abiertas de gestión al 27/11/2026.");
        expect(body).toContain("Cuotas vencidas");
        expect(body).toContain("Ajustes para confirmar");
        expect(body).not.toContain("Contratos por vencer"); // resuelta y descartada no cuentan
        expect(body).not.toContain(LESSEE_NAME);
        expect(body).not.toContain("Quispe");
        expect(body).not.toContain("1.000,00");
      }
      expect(mail.text).toContain("Alertas críticas: 1");
      expect(mail.text).toContain("Alertas de advertencia: 1");
      expect(mail.text).toContain("Alertas informativas: 1");
      expect(html(mail)).toContain(`href="${BASE}/smartprop/panel/gestion/alertas"`);
      expect(mail.text).toContain(`${BASE}/smartprop/panel/gestion/alertas`);
      // Sin sitio con color propio: el azul SmartProp por defecto del tema (el sitio de A publica el suyo).
      expect(html(mail)).toContain("Inmobiliaria A de prueba");
    });

    it("no le escribe a un admin inactivo ni a un agente", async () => {
      await h.migrator.query(
        `UPDATE "User" SET "role" = 'admin', "isActive" = false WHERE "id" = $1`,
        [h.seed.a.agentId],
      );
      await seedAlert("a", "overdue", "warning");
      await digestJob("a");
      await run();
      expect(sender.sent.map((mail) => mail.to[0])).toEqual([h.seed.a.ownerEmail]);
    });

    it("cuenta como nuevas las alertas creadas en el dia LOCAL del tenant (America/Argentina/Cordoba)", async () => {
      // 2026-11-27T01:00Z son las 22:00 del 26 en Cordoba: es del dia local 26, no del 27.
      await seedAlert("a", "overdue", "warning", { createdAt: "2026-11-27T01:00:00Z" });
      await seedAlert("a", "contract_ending", "info", { createdAt: "2026-11-20T15:00:00Z" });
      await digestJob("a", "2026-11-26" as LocalDay);
      await digestJob("a", "2026-11-27" as LocalDay);
      await run();
      const day26 = sender.sent.find((mail) => mail.text.includes("26/11/2026"))!;
      const day27 = sender.sent.find((mail) => mail.text.includes("27/11/2026"))!;
      expect(day26.text).toContain("Hoy aparecieron 1 alerta nueva.");
      expect(day27.text).toContain("Hoy no aparecieron alertas nuevas.");
    });

    it("L21-13 · con el resumen desactivado no envia (las alertas siguen en el panel)", async () => {
      await h.migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId","alertDigestEnabled") VALUES ($1,false)`,
        [tenantId("a")],
      );
      await seedAlert("a", "overdue", "critical");
      await digestJob("a");
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
    });

    it("sin alertas abiertas no envia", async () => {
      await seedAlert("a", "overdue", "critical", { status: "resolved" });
      await digestJob("a");
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.attempts).toBe(0);
    });

    it("idempotente por dia: un reintento del mismo job no duplica los emails", async () => {
      await seedAlert("a", "overdue", "critical");
      await digestJob("a");
      await run();
      const first = sender.sent.length;
      expect(first).toBe(1);
      await h.migrator.query(`UPDATE "OutboxJob" SET "status" = 'pending', "nextRunAt" = $1`, [
        new Date(h.clock.now().getTime() - 1_000),
      ]);
      await run();
      expect(sender.attempts).toBe(2);
      expect(sender.sent).toHaveLength(first);
    });

    it("un fallo parcial se reintenta sin duplicar al que ya recibio", async () => {
      await h.migrator.query(`UPDATE "User" SET "role" = 'admin' WHERE "id" = $1`, [
        h.seed.a.agentId,
      ]);
      await seedAlert("a", "overdue", "critical");
      await digestJob("a");
      sender.failNext = 0;
      sender.rejectWhen = undefined;
      // El primer destinatario sale; el segundo falla.
      let calls = 0;
      const original = sender.send.bind(sender);
      sender.send = async (message) => {
        calls += 1;
        if (calls === 2) throw new Error("proveedor caido");
        return original(message);
      };
      await run();
      expect(await jobStatus()).toEqual(["pending"]);
      sender.send = original;
      h.clock.advance(120_000);
      await run();
      expect(await jobStatus()).toEqual(["done"]);
      expect(sender.sent).toHaveLength(2);
    });

    it("aislamiento: el resumen de A cuenta solo las alertas de A y le escribe solo a A", async () => {
      await seedAlert("a", "overdue", "critical");
      await seedAlert("b", "overdue", "critical");
      await seedAlert("b", "contract_ending", "warning");
      await seedAlert("b", "adjustment_proposed", "info");
      await digestJob("a");
      await digestJob("b");
      await run(["a"]);
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]!.to).toEqual([h.seed.a.ownerEmail]);
      expect(sender.sent[0]!.text).toContain("Tenés 1 alerta abierta de gestión");
      expect(sender.sent[0]!.text).not.toContain("Contratos por vencer");
      // El job de B no se proceso (no se pidio su tenant).
      const rows = await outboxRows(h.migrator, `"tenantId" = '${tenantId("b")}'`);
      expect(rows.map((row) => row.status)).toEqual(["pending"]);
    });

    it("una clave de job que no es la del resumen del tenant falla", async () => {
      await seedAlert("a", "overdue", "critical");
      await enqueue("a", alertsDigestIdempotencyKey(tenantId("b"), DAY), {
        template: "alerts_digest",
      });
      await run();
      expect(sender.attempts).toBe(0);
      expect(await jobStatus()).toEqual(["pending"]);
    });

    it("SEC-30 · el outbox solo guarda la etiqueta; los logs no llevan emails ni nombres", async () => {
      const personId = await seedNamedPerson("a");
      await seedAlert("a", "overdue", "critical", { personId });
      await digestJob("a");
      await run();
      const rows = await h.migrator.query<{ payload: object }>(`SELECT "payload" FROM "OutboxJob"`);
      expect(rows.rows[0]!.payload).toEqual({ template: "alerts_digest" });
      const everything = JSON.stringify([rows.rows, logs]);
      for (const secret of [h.seed.a.ownerEmail, LESSEE_NAME, LESSEE_EMAIL]) {
        expect(everything).not.toContain(secret);
      }
    });
  });
});
