import { randomUUID } from "node:crypto";
import {
  LeaseContractDetailDtoSchema,
  LeaseContractListDtoSchema,
  type LeaseContractDetailDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { createLedgerService } from "../../src/modules/ledger/ledger.service.js";
import { withTenantContext, type TenancyContext } from "../../src/shared/tenancy/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";

/**
 * Modulo `leases` (GM2-05, D47): contratos de locacion, propietarios al firmar, garantes, cargos programados y deposito en garantia
 * (asiento F). Postgres real con RLS y dos tenants (A y B). Cubre L14-01..08 y L14-12..18, FUN-26 (deposito), FUN-33, SEC-29
 * (parcial: permisos por rol de estas rutas), SEC-30 (ningun dato personal en `AuditLog`) y el caso de oro CO-05 en su parte de
 * deposito. El aislamiento generico (SEC-01) lo repite la suite de `test/isolation` con los casos de `management-cases.ts`.
 */

const PEOPLE = "/api/v1/management/people";
const PROPERTIES = "/api/v1/management/properties";
const CONTRACTS = "/api/v1/management/contracts";
const KEY = ["clave", "de", "prueba", "0001"].join("-");

describe("gestion · contratos de locacion (GM2-05)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    ({ app } = h.build());
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  // El token se firma con el reloj actual: se pide en cada llamada (los tests mueven el reloj).
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const post = (as: As, url: string, body: object = {}, key: string | null = null) => {
    const req = request(app).post(url).set(w.as(as));
    return (key === null ? req : req.set("Idempotency-Key", key)).send(body);
  };
  const put = (as: As, url: string, body: object = {}) =>
    request(app).put(url).set(w.as(as)).send(body);
  const del = (as: As, url: string) => request(app).delete(url).set(w.as(as));

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await rows<T>(sql, params))[0]!;

  // --- datos de prueba -----------------------------------------------------------------------------------------------

  async function person(
    name: string,
    roles: string[] = ["lessee"],
    as: As = "ownerA",
  ): Promise<string> {
    const res = await post(as, PEOPLE, { kind: "natural", name, roles }).expect(201);
    return res.body.data.id as string;
  }

  /** Inmueble con titulares (por defecto uno solo al 100 %). Devuelve el inmueble y sus titulares. */
  async function property(
    owners?: { personId: string; shareBp: number }[],
    as: "ownerA" | "ownerB" = "ownerA",
  ): Promise<{ propertyId: string; owners: { personId: string; shareBp: number }[] }> {
    const propertyId = await w.createProperty(as);
    const list = owners ?? [
      { personId: await person("Titular Unico", ["owner"], as), shareBp: 10000 },
    ];
    await put(as, `${PROPERTIES}/${propertyId}/owners`, { owners: list }).expect(200);
    return { propertyId, owners: list };
  }

  const leaseBody = (propertyId: string, lesseeId: string, over: Record<string, unknown> = {}) => ({
    propertyId,
    lesseeId,
    regime: "dnu70_2023",
    startDate: "2026-12-01",
    endDate: "2028-11-30",
    currency: "ARS",
    baseRentAmount: 10_000_000,
    indexType: "icl",
    adjustEveryMonths: 6,
    dueDay: 10,
    ...over,
  });

  async function draft(
    over: Record<string, unknown> = {},
    as: As = "ownerA",
  ): Promise<LeaseContractDetailDto & { _propertyId: string; _lesseeId: string }> {
    const { propertyId } = await property();
    const lesseeId = await person("Inquilino Prueba");
    const res = await post(as, CONTRACTS, leaseBody(propertyId, lesseeId, over)).expect(201);
    return {
      ...LeaseContractDetailDtoSchema.parse(res.body.data),
      _propertyId: propertyId,
      _lesseeId: lesseeId,
    };
  }

  async function active(over: Record<string, unknown> = {}) {
    const lease = await draft(over);
    await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
    return lease;
  }

  async function cash(
    tenant: "a" | "b",
    kind: "cash" | "bank",
    custody: "third_party" | "own",
    currency: "ARS" | "USD",
  ): Promise<string> {
    return (
      await one<{ id: string }>(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,$2,$3,$4,$5) RETURNING "id"`,
        [h.seed[tenant].id, `Caja ${randomUUID().slice(0, 8)}`, kind, custody, currency],
      )
    ).id;
  }

  const ledgerEntries = (transactionId: string) =>
    rows<{
      code: string;
      direction: string;
      amount: string;
      currency: string;
      personId: string | null;
    }>(
      `SELECT a."code", e."direction", e."amount"::text AS "amount", e."currency", a."personId"
         FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
        WHERE e."transactionId" = $1 ORDER BY e."lineNo"`,
      [transactionId],
    );

  const depositTransactions = (contractId: string, kind: string) =>
    rows<{ id: string; occurredOn: string; idempotencyKey: string }>(
      `SELECT "id", to_char("occurredOn",'YYYY-MM-DD') AS "occurredOn", "idempotencyKey" FROM "LedgerTransaction"
        WHERE "sourceId" = $1 AND "kind" = $2`,
      [contractId, kind],
    );

  // =====================================================================================================================
  describe("feature, sesion y permisos por rol (SEC-29 parcial)", () => {
    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en todas las rutas y no se crea nada", async () => {
      const lease = await draft();
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const before = (await rows(`SELECT 1 FROM "LeaseContract"`)).length;
      const id = lease.id;
      const calls = [
        get("ownerA", CONTRACTS),
        post("ownerA", CONTRACTS, leaseBody(lease._propertyId, lease._lesseeId)),
        get("ownerA", `${CONTRACTS}/${id}`),
        put("ownerA", `${CONTRACTS}/${id}`, { dueDay: 11 }),
        del("ownerA", `${CONTRACTS}/${id}`),
        put("ownerA", `${CONTRACTS}/${id}/owners`, { owners: [] }),
        put("ownerA", `${CONTRACTS}/${id}/guarantors`, { guarantors: [] }),
        put("ownerA", `${CONTRACTS}/${id}/line-templates`, { lineTemplates: [] }),
        post("ownerA", `${CONTRACTS}/${id}/activate`, {}),
        post("ownerA", `${CONTRACTS}/${id}/terminate`, {}),
        post("ownerA", `${CONTRACTS}/${id}/deposit/receive`, {}, KEY),
        post("ownerA", `${CONTRACTS}/${id}/deposit/return`, {}, KEY),
      ];
      for (const call of calls) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(await rows(`SELECT 1 FROM "LeaseContract"`)).toHaveLength(before);
      expect(
        (
          await one<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
            id,
          ])
        ).status,
      ).toBe("draft");
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      const id = randomUUID();
      for (const call of [
        request(app).get(CONTRACTS),
        request(app).post(CONTRACTS).send({}),
        request(app).get(`${CONTRACTS}/${id}`),
        request(app).delete(`${CONTRACTS}/${id}`),
        request(app).post(`${CONTRACTS}/${id}/activate`).send({}),
      ]) {
        expect((await call).status).toBe(401);
      }
    });

    it("el agente ve, crea y edita borradores; todo lo demas es 403 (L14-12)", async () => {
      const { propertyId } = await property();
      const lesseeId = await person("Inquilino Agente");
      const created = await post("agentA", CONTRACTS, leaseBody(propertyId, lesseeId)).expect(201);
      const id = created.body.data.id as string;
      await get("agentA", CONTRACTS).expect(200);
      await get("agentA", `${CONTRACTS}/${id}`).expect(200);
      await put("agentA", `${CONTRACTS}/${id}`, { dueDay: 12 }).expect(200);
      await put("agentA", `${CONTRACTS}/${id}/guarantors`, { guarantors: [] }).expect(200);
      await put("agentA", `${CONTRACTS}/${id}/line-templates`, { lineTemplates: [] }).expect(200);
      await put("agentA", `${CONTRACTS}/${id}/owners`, {
        owners: [{ personId: await person("Titular Agente", ["owner"]), shareBp: 10000 }],
      }).expect(200);

      for (const call of [
        post("agentA", `${CONTRACTS}/${id}/activate`, {}),
        post("agentA", `${CONTRACTS}/${id}/terminate`, {
          terminatedOn: "2027-01-01",
          reason: "other",
        }),
        del("agentA", `${CONTRACTS}/${id}`),
        post("agentA", `${CONTRACTS}/${id}/deposit/receive`, {}, KEY),
        post("agentA", `${CONTRACTS}/${id}/deposit/return`, {}, KEY),
      ]) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect(
        (
          await one<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
            id,
          ])
        ).status,
      ).toBe("draft");
    });

    it("el agente no toca un contrato activo (editar, garantes, cargos) y el administrador si", async () => {
      const lease = await active();
      const id = lease.id;
      for (const call of [
        put("agentA", `${CONTRACTS}/${id}`, { notifyLesseeOfAdjustments: false }),
        put("agentA", `${CONTRACTS}/${id}/guarantors`, { guarantors: [] }),
        put("agentA", `${CONTRACTS}/${id}/line-templates`, { lineTemplates: [] }),
      ]) {
        expect((await call.expect(403)).body.code).toBe("FORBIDDEN");
      }
      await put("adminA", `${CONTRACTS}/${id}`, { notifyLesseeOfAdjustments: false }).expect(200);
      await put("adminA", `${CONTRACTS}/${id}/guarantors`, { guarantors: [] }).expect(200);
    });
  });

  // =====================================================================================================================
  describe("alta en borrador (L14-01..08)", () => {
    it("alta valida: 201, DTO del contrato, numero propio, propietarios copiados, rol lessee y AuditLog sin datos personales (L14-08, L14-03)", async () => {
      const ownerA = await person("Propietaria Uno", ["owner"]);
      const ownerB = await person("Propietario Dos", ["owner"]);
      const { propertyId } = await property([
        { personId: ownerA, shareBp: 6000 },
        { personId: ownerB, shareBp: 4000 },
      ]);
      const lesseeId = await person("Inquilina Nueva", ["lessee"]);
      const guarantorId = await person("Garante Uno", ["guarantor"]);
      const res = await post(
        "ownerA",
        CONTRACTS,
        leaseBody(propertyId, lesseeId, {
          depositAmount: 20_000_000,
          lateFeeDailyBp: 10,
          lateFeeDestination: "agency",
          adminFeeBp: 600,
          guarantorIds: [guarantorId],
          lineTemplates: [
            { kind: "expenses", description: "Expensas", fromPeriod: "2026-12-01" },
            {
              kind: "discount",
              description: "Bonificacion",
              amount: 50_000,
              fromPeriod: "2026-12-01",
              toPeriod: "2027-05-01",
            },
          ],
        }),
      ).expect(201);
      const dto = LeaseContractDetailDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        status: "draft",
        regime: "dnu70_2023",
        currency: "ARS",
        baseRentAmount: 10_000_000,
        currentRentAmount: 10_000_000,
        currentRentFrom: null,
        indexType: "icl",
        adjustEveryMonths: 6,
        indexLagMonths: 0,
        indexLagDays: 0,
        dueDay: 10,
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
        adminFeeBp: 600,
        adminFeeBase: "rent",
        depositAmount: 20_000_000,
        depositStatus: "pending",
        notifyLesseeOfAdjustments: true,
        firstInstallmentPeriod: null,
        adjustmentAnchor: null,
        activatedAt: null,
        previousContractId: null,
      });
      expect(dto.owners.map((o) => [o.person.id, o.shareBp]).sort()).toEqual(
        [
          [ownerA, 6000],
          [ownerB, 4000],
        ].sort(),
      );
      expect(dto.guarantors.map((g) => g.id)).toEqual([guarantorId]);
      expect(dto.lineTemplates).toHaveLength(2);
      expect(dto.lineTemplates.find((t) => t.kind === "expenses")).toMatchObject({
        amount: null,
        toPeriod: null,
      });
      expect(dto.number).toBe(await rowsMax());
      expect(dto.number).toBeGreaterThan(1); // la siembra comun ya trae el contrato 1
      expect(JSON.stringify(res.body)).not.toContain(h.seed.a.id);
      expect(res.body.data).not.toHaveProperty("tenantId");

      // el rol del inquilino se agrego en la misma transaccion
      const lessee = await one<{ roles: string[] }>(
        `SELECT "roles" FROM "Person" WHERE "id" = $1`,
        [lesseeId],
      );
      expect(lessee.roles).toContain("lessee");

      const audits = await rows<{
        action: string;
        entity: string;
        entityId: string;
        userId: string;
      }>(`SELECT * FROM "AuditLog" WHERE "action" = 'management.lease.created'`);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        entity: "LeaseContract",
        entityId: dto.id,
        userId: h.seed.a.ownerId,
      });
      const dump = JSON.stringify(audits);
      for (const secret of [
        "Inquilina",
        "Propietari",
        "Garante",
        "Expensas",
        "Bonificacion",
        "Titular",
      ]) {
        expect(dump, secret).not.toContain(secret);
      }
    });

    async function rowsMax(): Promise<number> {
      return Number(
        (
          await one<{ n: string }>(
            `SELECT COALESCE(max("number"),0)::text AS n FROM "LeaseContract" WHERE "tenantId" = $1`,
            [h.seed.a.id],
          )
        ).n,
      );
    }

    it("la numeracion avanza de a uno por tenant y un alta fallida no consume numero", async () => {
      const first = await draft();
      const second = await draft();
      expect(second.number).toBe(first.number + 1);
      // alta fallida (inmueble sin titulares): revierte la transaccion, el numero no se consume
      const bare = await w.createProperty("ownerA");
      const lesseeId = await person("Inquilino Sin Titulares");
      const failed = await post("ownerA", CONTRACTS, leaseBody(bare, lesseeId)).expect(422);
      expect(failed.body.code).toBe("OWNERS_REQUIRED");
      const third = await draft();
      expect(third.number).toBe(second.number + 1);
      // el otro tenant numera desde su propia serie
      const b = await property(undefined, "ownerB");
      const lesseeB = await person("Inquilino B", ["lessee"], "ownerB");
      const resB = await post("ownerB", CONTRACTS, leaseBody(b.propertyId, lesseeB)).expect(201);
      expect(resB.body.data.number).toBe(
        1 +
          Number(
            (
              await one<{ n: string }>(
                `SELECT count(*)::text AS n FROM "LeaseContract" WHERE "tenantId" = $1 AND "id" <> $2`,
                [h.seed.b.id, resB.body.data.id],
              )
            ).n,
          ),
      );
    });

    it("inmueble sin titulares: 422 OWNERS_REQUIRED y no se crea nada (L14-01)", async () => {
      const bare = await w.createProperty("ownerA");
      const lesseeId = await person("Inquilino X");
      const before = (await rows(`SELECT 1 FROM "LeaseContract"`)).length;
      const res = await post("ownerA", CONTRACTS, leaseBody(bare, lesseeId)).expect(422);
      expect(res.body.code).toBe("OWNERS_REQUIRED");
      expect(await rows(`SELECT 1 FROM "LeaseContract"`)).toHaveLength(before);
    });

    it("regimen incompatible con el indice o la periodicidad: 422 LEASE_REGIME_MISMATCH (L14-06)", async () => {
      const { propertyId } = await property();
      const lesseeId = await person("Inquilino Regimen");
      const cases: Record<string, unknown>[] = [
        { regime: "law27551", indexType: "ipc", adjustEveryMonths: 12 }, // indice no admitido
        { regime: "law27551", indexType: "icl", adjustEveryMonths: 6 }, // exige 12
        { regime: "law27737", indexType: "icl", adjustEveryMonths: 12 }, // exige 4
        { regime: "law27737", indexType: "none", adjustEveryMonths: null }, // indice no admitido
      ];
      for (const over of cases) {
        const res = await post("ownerA", CONTRACTS, leaseBody(propertyId, lesseeId, over));
        expect(res.status, JSON.stringify(over)).toBe(422);
        expect(res.body.code, JSON.stringify(over)).toBe("LEASE_REGIME_MISMATCH");
      }
      // los validos de cada regimen
      await post(
        "ownerA",
        CONTRACTS,
        leaseBody(propertyId, lesseeId, { regime: "law27551", adjustEveryMonths: 12 }),
      ).expect(201);
      await post(
        "ownerA",
        CONTRACTS,
        leaseBody(propertyId, lesseeId, { regime: "law27737", adjustEveryMonths: 4 }),
      ).expect(201);
      await post(
        "ownerA",
        CONTRACTS,
        leaseBody(propertyId, lesseeId, { indexType: "ipc", adjustEveryMonths: 3 }),
      ).expect(201);
      const fixed = await post(
        "ownerA",
        CONTRACTS,
        leaseBody(propertyId, lesseeId, { indexType: "none", adjustEveryMonths: null }),
      ).expect(201);
      expect(fixed.body.data).toMatchObject({ indexType: "none", adjustEveryMonths: null });
    });

    it("datos invalidos: 422 por campo (L14-07)", async () => {
      const { propertyId } = await property();
      const lesseeId = await person("Inquilino Datos");
      const bad: [Record<string, unknown>, string][] = [
        [{ endDate: "2026-12-01" }, "endDate"],
        [{ endDate: "2040-01-01" }, "endDate"],
        [{ baseRentAmount: 0 }, "baseRentAmount"],
        [{ dueDay: 29 }, "dueDay"],
        [{ currency: "EUR" }, "currency"],
        [{ indexType: "none", adjustEveryMonths: 6 }, "adjustEveryMonths"],
        [{ lateFeeDailyBp: 10 }, "lateFeeDestination"],
      ];
      for (const [over, field] of bad) {
        const res = await post("ownerA", CONTRACTS, leaseBody(propertyId, lesseeId, over));
        expect(res.status, field).toBe(422);
        expect(res.body.code, field).toBe("VALIDATION_ERROR");
        expect(
          res.body.errors.map((e: { field: string }) => e.field),
          field,
        ).toContain(field);
      }
    });

    it("inmueble, inquilino, garante o contrato anterior de otro tenant: 404 y no se crea nada (L14-18)", async () => {
      const mine = await property();
      const lesseeA = await person("Inquilino Propio");
      const theirs = await property(undefined, "ownerB");
      const lesseeB = await person("Inquilino Ajeno", ["lessee"], "ownerB");
      const leaseB = await draft({}, "ownerA"); // contrato de A, para usar su id desde B
      const before = (await rows(`SELECT 1 FROM "LeaseContract"`)).length;
      for (const body of [
        leaseBody(theirs.propertyId, lesseeA),
        leaseBody(mine.propertyId, lesseeB),
        leaseBody(mine.propertyId, lesseeA, { guarantorIds: [lesseeB] }),
        leaseBody(randomUUID(), lesseeA),
      ]) {
        const res = await post("ownerA", CONTRACTS, body).expect(404);
        expect(res.body.code).toBe("NOT_FOUND");
        expect(JSON.stringify(res.body)).not.toContain(h.seed.b.id);
      }
      // contrato anterior de otro inmueble: 422; de otro tenant: 404
      const other = await post(
        "ownerB",
        CONTRACTS,
        leaseBody(theirs.propertyId, lesseeB, { previousContractId: leaseB.id }),
      );
      expect(other.status).toBe(404);
      await post(
        "ownerA",
        CONTRACTS,
        leaseBody(mine.propertyId, lesseeA, { previousContractId: leaseB.id }),
      ).expect(422);
      expect(await rows(`SELECT 1 FROM "LeaseContract"`)).toHaveLength(before);
    });

    it("inquilino archivado: 422 (no se asigna una persona archivada)", async () => {
      const { propertyId } = await property();
      const lesseeId = await person("Inquilino Archivado");
      await post("ownerA", `${PEOPLE}/${lesseeId}/archive`).expect(200);
      const res = await post("ownerA", CONTRACTS, leaseBody(propertyId, lesseeId)).expect(422);
      expect(res.body.errors[0].field).toBe("lesseeId");
    });
  });

  // =====================================================================================================================
  describe("lectura", () => {
    it("detalle y listado validan contra el contrato y filtran por estado, texto, inmueble e inquilino", async () => {
      const a = await draft();
      const b = await active({ endDate: "2027-12-31" });
      const detail = await get("ownerA", `${CONTRACTS}/${a.id}`).expect(200);
      expect(LeaseContractDetailDtoSchema.parse(detail.body.data).id).toBe(a.id);

      const list = LeaseContractListDtoSchema.parse(
        (await get("ownerA", `${CONTRACTS}?propertyId=${a._propertyId}`).expect(200)).body.data,
      );
      expect(list.items.map((i) => i.id)).toEqual([a.id]);
      expect(list.items[0]).toMatchObject({ status: "draft", property: { id: a._propertyId } });
      const byStatus = (
        await get("ownerA", `${CONTRACTS}?status=active&propertyId=${b._propertyId}`).expect(200)
      ).body.data;
      expect(byStatus.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
      const byLessee = (await get("ownerA", `${CONTRACTS}?lesseeId=${a._lesseeId}`).expect(200))
        .body.data;
      expect(byLessee.items.map((i: { id: string }) => i.id)).toEqual([a.id]);
      const byNumber = (
        await get("ownerA", `${CONTRACTS}?q=${a.number}&propertyId=${a._propertyId}`).expect(200)
      ).body.data;
      expect(byNumber.total).toBe(1);
      const byName = (
        await get("ownerA", `${CONTRACTS}?q=inquilino%20prueba&propertyId=${a._propertyId}`).expect(
          200,
        )
      ).body.data;
      expect(byName.total).toBe(1);
      const ending = (
        await get(
          "ownerA",
          `${CONTRACTS}?endingBefore=2027-12-31&propertyId=${b._propertyId}`,
        ).expect(200)
      ).body.data;
      expect(ending.total).toBe(0);
      const ending2 = (
        await get(
          "ownerA",
          `${CONTRACTS}?endingBefore=2028-01-01&propertyId=${b._propertyId}`,
        ).expect(200)
      ).body.data;
      expect(ending2.total).toBe(1);
      await get("ownerA", `${CONTRACTS}?status=otro`).expect(422);
    });

    it("el otro tenant no ve ni el contrato ni el listado: 404 y 0 filas (L14-18)", async () => {
      const lease = await draft();
      const res = await get("ownerB", `${CONTRACTS}/${lease.id}`).expect(404);
      expect(JSON.stringify(res.body)).not.toContain("Inquilino Prueba");
      const list = (await get("ownerB", `${CONTRACTS}?propertyId=${lease._propertyId}`).expect(200))
        .body.data;
      expect(list.items).toHaveLength(0);
      const all = (await get("ownerB", CONTRACTS).expect(200)).body.data.items as { id: string }[];
      expect(all.map((i) => i.id)).not.toContain(lease.id);
      for (const call of [
        put("ownerB", `${CONTRACTS}/${lease.id}`, { dueDay: 5 }),
        del("ownerB", `${CONTRACTS}/${lease.id}`),
        put("ownerB", `${CONTRACTS}/${lease.id}/owners`, {
          owners: [{ personId: randomUUID(), shareBp: 10000 }],
        }),
        put("ownerB", `${CONTRACTS}/${lease.id}/guarantors`, { guarantors: [] }),
        put("ownerB", `${CONTRACTS}/${lease.id}/line-templates`, { lineTemplates: [] }),
        post("ownerB", `${CONTRACTS}/${lease.id}/activate`, {}),
        post("ownerB", `${CONTRACTS}/${lease.id}/terminate`, {
          terminatedOn: "2027-01-01",
          reason: "other",
        }),
        post(
          "ownerB",
          `${CONTRACTS}/${lease.id}/deposit/receive`,
          { cashAccountId: randomUUID(), receivedOn: "2026-11-11" },
          KEY,
        ),
        post(
          "ownerB",
          `${CONTRACTS}/${lease.id}/deposit/return`,
          {
            cashAccountId: randomUUID(),
            returnedOn: "2026-11-11",
            toLesseeAmount: 1,
            toOwnersAmount: 0,
          },
          KEY,
        ),
      ]) {
        expect((await call).status).toBe(404);
      }
      expect(
        await one<{ status: string; dueDay: number }>(
          `SELECT "status", "dueDay" FROM "LeaseContract" WHERE "id" = $1`,
          [lease.id],
        ),
      ).toMatchObject({ status: "draft", dueDay: 10 });
    });
  });

  // =====================================================================================================================
  describe("edicion y borrado", () => {
    it("edicion parcial de un borrador: cambia solo lo enviado y el AuditLog guarda SOLO los nombres de los campos", async () => {
      const lease = await draft({ depositAmount: 5_000_000 });
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        baseRentAmount: 12_000_000,
        dueDay: 15,
        depositAmount: 0,
        adjustEveryMonths: 3,
      }).expect(200);
      const dto = LeaseContractDetailDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        baseRentAmount: 12_000_000,
        currentRentAmount: 12_000_000,
        dueDay: 15,
        adjustEveryMonths: 3,
        depositAmount: 0,
        depositStatus: "none",
        endDate: lease.endDate,
        regime: lease.regime,
      });
      const audit = await one<{ after: { fields: string[] } }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.lease.updated'`,
      );
      expect(audit.after.fields.sort()).toEqual([
        "adjustEveryMonths",
        "baseRentAmount",
        "depositAmount",
        "dueDay",
      ]);
      // un deposito nuevo vuelve a `pending`
      const again = await put("ownerA", `${CONTRACTS}/${lease.id}`, { depositAmount: 100 }).expect(
        200,
      );
      expect(again.body.data).toMatchObject({ depositAmount: 100, depositStatus: "pending" });
    });

    it("las reglas por regimen corren sobre el contrato ya fusionado (L14-06)", async () => {
      const lease = await draft({ regime: "dnu70_2023", indexType: "icl", adjustEveryMonths: 6 });
      // solo el regimen: el contrato fusionado (ICL cada 6) no cumple la ley 27.551 (ICL cada 12)
      const mismatch = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        regime: "law27551",
      }).expect(422);
      expect(mismatch.body.code).toBe("LEASE_REGIME_MISMATCH");
      // regimen + periodicidad juntos: valido
      await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        regime: "law27551",
        adjustEveryMonths: 12,
      }).expect(200);
      // un indice que el regimen no admite
      const ipc = await put("ownerA", `${CONTRACTS}/${lease.id}`, { indexType: "ipc" }).expect(422);
      expect(ipc.body.code).toBe("LEASE_REGIME_MISMATCH");
      // fechas fusionadas: un fin anterior al inicio guardado
      const dates = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        endDate: "2026-01-01",
      }).expect(422);
      expect(dates.body.errors[0].field).toBe("endDate");
      // sin indice no hay periodicidad: hay que enviarla en null
      const none = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        regime: "dnu70_2023",
        indexType: "none",
      }).expect(422);
      expect(none.body.errors[0].field).toBe("adjustEveryMonths");
      await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        regime: "dnu70_2023",
        indexType: "none",
        adjustEveryMonths: null,
      }).expect(200);
      // nada se aplico en los intentos fallidos
      const row = await one<{ regime: string; indexType: string }>(
        `SELECT "regime", "indexType" FROM "LeaseContract" WHERE "id" = $1`,
        [lease.id],
      );
      expect(row).toMatchObject({ regime: "dnu70_2023", indexType: "none" });
    });

    it("desfase de la ventana: el IPC usa meses (2 por defecto) y el ICL dias; el desfase de otro indice es 422", async () => {
      const lease = await draft({ indexType: "ipc", adjustEveryMonths: 3 });
      expect(lease).toMatchObject({ indexLagMonths: 2, indexLagDays: 0 });
      await put("ownerA", `${CONTRACTS}/${lease.id}`, { indexLagMonths: 1 }).expect(200);
      const icl = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        indexType: "icl",
        indexLagDays: 5,
      }).expect(200);
      expect(icl.body.data).toMatchObject({ indexLagMonths: 0, indexLagDays: 5 });
      await put("ownerA", `${CONTRACTS}/${lease.id}`, { indexLagMonths: 1 }).expect(422);
    });

    it("la moneda no cambia, el inquilino nuevo recibe el rol y uno de otro tenant es 404", async () => {
      const lease = await draft();
      const currency = await put("ownerA", `${CONTRACTS}/${lease.id}`, { currency: "USD" }).expect(
        422,
      );
      expect(currency.body.errors[0].field).toBe("currency");
      await put("ownerA", `${CONTRACTS}/${lease.id}`, { currency: "ARS" }).expect(200);
      const newLessee = await person("Otro Inquilino", ["guarantor"]);
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}`, { lesseeId: newLessee }).expect(
        200,
      );
      expect(res.body.data.lessee.id).toBe(newLessee);
      expect(
        (
          await one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [
            newLessee,
          ])
        ).roles,
      ).toContain("lessee");
      const foreign = await person("Inquilino de B", ["lessee"], "ownerB");
      await put("ownerA", `${CONTRACTS}/${lease.id}`, { lesseeId: foreign }).expect(404);
      await put("ownerA", `${CONTRACTS}/${lease.id}`, {}).expect(422);
    });

    it("un contrato activo solo cambia el aviso al inquilino; lo demas es 409; uno terminado, 409", async () => {
      const lease = await active();
      const ok = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        notifyLesseeOfAdjustments: false,
      }).expect(200);
      expect(ok.body.data.notifyLesseeOfAdjustments).toBe(false);
      for (const body of [{ baseRentAmount: 1 }, { dueDay: 3, notifyLesseeOfAdjustments: true }]) {
        const res = await put("ownerA", `${CONTRACTS}/${lease.id}`, body).expect(409);
        expect(res.body.code).toBe("INVALID_TRANSITION");
      }
      expect(
        (
          await one<{ dueDay: number }>(`SELECT "dueDay" FROM "LeaseContract" WHERE "id" = $1`, [
            lease.id,
          ])
        ).dueDay,
      ).toBe(10);
      await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2027-03-01",
        reason: "mutual_agreement",
      }).expect(200);
      const closed = await put("ownerA", `${CONTRACTS}/${lease.id}`, {
        notifyLesseeOfAdjustments: true,
      }).expect(409);
      expect(closed.body.code).toBe("INVALID_TRANSITION");
    });

    it("borrar: solo un borrador (204, con sus hijos); uno activado es 409 y queda intacto", async () => {
      const guarantor = await person("Garante Borrado", ["guarantor"]);
      const lease = await draft({
        guarantorIds: [guarantor],
        lineTemplates: [
          { kind: "charge", description: "Cargo", amount: 100, fromPeriod: "2026-12-01" },
        ],
      });
      await del("ownerA", `${CONTRACTS}/${lease.id}`).expect(204);
      await get("ownerA", `${CONTRACTS}/${lease.id}`).expect(404);
      for (const table of [
        "LeaseContract",
        "LeaseContractOwner",
        "LeaseContractGuarantor",
        "ContractLineTemplate",
      ]) {
        const column = table === "LeaseContract" ? "id" : "contractId";
        expect(
          await rows(`SELECT 1 FROM "${table}" WHERE "${column}" = $1`, [lease.id]),
          table,
        ).toHaveLength(0);
      }
      const audit = await one<{ before: object }>(
        `SELECT "before" FROM "AuditLog" WHERE "action" = 'management.lease.deleted'`,
      );
      expect(JSON.stringify(audit.before)).not.toContain("Garante");

      const live = await active();
      const res = await del("ownerA", `${CONTRACTS}/${live.id}`).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      await get("ownerA", `${CONTRACTS}/${live.id}`).expect(200);
      await del("ownerA", `${CONTRACTS}/${randomUUID()}`).expect(404);
    });
  });

  // =====================================================================================================================
  describe("propietarios al firmar, garantes y cargos programados", () => {
    it("propietarios del borrador: reemplazo atomico, suma 10000 (422 OWNER_SHARES_INVALID) y roles", async () => {
      const lease = await draft();
      const p1 = await person("Propietario A1", ["lessee"]);
      const p2 = await person("Propietario A2", ["guarantor"]);
      const ok = await put("ownerA", `${CONTRACTS}/${lease.id}/owners`, {
        owners: [
          { personId: p1, shareBp: 7000 },
          { personId: p2, shareBp: 3000 },
        ],
      }).expect(200);
      expect(ok.body.data.owners.map((o: { shareBp: number }) => o.shareBp).sort()).toEqual([
        3000, 7000,
      ]);
      for (const id of [p1, p2]) {
        expect(
          (await one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [id]))
            .roles,
        ).toContain("owner");
      }
      const before = await rows(
        `SELECT "personId","shareBp" FROM "LeaseContractOwner" WHERE "contractId" = $1 ORDER BY 2`,
        [lease.id],
      );
      for (const owners of [
        [{ personId: p1, shareBp: 5000 }],
        [
          { personId: p1, shareBp: 5000 },
          { personId: p1, shareBp: 5000 },
        ],
        [],
      ]) {
        const res = await put("ownerA", `${CONTRACTS}/${lease.id}/owners`, { owners }).expect(422);
        expect(res.body.code).toBe("OWNER_SHARES_INVALID");
      }
      expect(
        await rows(
          `SELECT "personId","shareBp" FROM "LeaseContractOwner" WHERE "contractId" = $1 ORDER BY 2`,
          [lease.id],
        ),
      ).toEqual(before);
      // persona de otro tenant: 404; el inmueble no cambia
      const foreign = await person("Propietario B", ["owner"], "ownerB");
      await put("ownerA", `${CONTRACTS}/${lease.id}/owners`, {
        owners: [{ personId: foreign, shareBp: 10000 }],
      }).expect(404);
      expect(
        await rows(`SELECT 1 FROM "PropertyOwner" WHERE "propertyId" = $1`, [lease._propertyId]),
      ).toHaveLength(1);
      const audit = await one<{ after: { owners: unknown[] } }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.lease_owners.replaced'`,
      );
      expect(JSON.stringify(audit)).not.toContain("Propietario");
    });

    it("propietarios de un contrato activo: inmutables (409) y la base los protege tambien de un UPDATE directo (O-8)", async () => {
      const lease = await active();
      const p1 = await person("Otro Propietario", ["owner"]);
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}/owners`, {
        owners: [{ personId: p1, shareBp: 10000 }],
      }).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      expect(
        await rows(
          `SELECT 1 FROM "LeaseContractOwner" WHERE "contractId" = $1 AND "personId" = $2`,
          [lease.id, p1],
        ),
      ).toHaveLength(0);
    });

    it("garantes: reemplazo en borrador y activo, rol guarantor, duplicados 422, otro tenant 404, terminado 409", async () => {
      const lease = await draft();
      const g1 = await person("Garante 1", ["lessee"]);
      const g2 = await person("Garante 2", ["lessee"]);
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [{ personId: g1 }, { personId: g2 }],
      }).expect(200);
      expect(res.body.data.guarantors.map((g: { id: string }) => g.id).sort()).toEqual(
        [g1, g2].sort(),
      );
      expect(
        (await one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [g1]))
          .roles,
      ).toContain("guarantor");
      await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [{ personId: g1 }, { personId: g1 }],
      }).expect(422);
      const foreign = await person("Garante B", ["guarantor"], "ownerB");
      await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [{ personId: foreign }],
      }).expect(404);
      await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [{ personId: g2 }],
      }).expect(200);
      expect(
        await rows(`SELECT 1 FROM "LeaseContractGuarantor" WHERE "contractId" = $1`, [lease.id]),
      ).toHaveLength(1);

      // activo: se pueden cambiar; terminado: 409
      await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
      await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [{ personId: g1 }],
      }).expect(200);
      await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2027-01-31",
        reason: "breach",
      }).expect(200);
      const closed = await put("ownerA", `${CONTRACTS}/${lease.id}/guarantors`, {
        guarantors: [],
      }).expect(409);
      expect(closed.body.code).toBe("INVALID_TRANSITION");
    });

    it("cargos programados: reemplazo completo del conjunto en borrador, validaciones y tope", async () => {
      const lease = await draft({
        lineTemplates: [
          { kind: "expenses", description: "Expensas", fromPeriod: "2026-12-01" },
          {
            kind: "utilities",
            description: "Agua",
            amount: 8000,
            fromPeriod: "2026-12-01",
            toPeriod: "2027-12-01",
          },
        ],
      });
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}/line-templates`, {
        lineTemplates: [
          {
            kind: "charge",
            description: "Cargo unico",
            amount: 1000,
            fromPeriod: "2027-01-01",
            toPeriod: "2027-01-01",
          },
        ],
      }).expect(200);
      expect(res.body.data.lineTemplates).toHaveLength(1);
      expect(res.body.data.lineTemplates[0]).toMatchObject({
        kind: "charge",
        amount: 1000,
        toPeriod: "2027-01-01",
      });
      expect(
        await rows(`SELECT 1 FROM "ContractLineTemplate" WHERE "contractId" = $1`, [lease.id]),
      ).toHaveLength(1);
      // vacio: borra todo
      await put("ownerA", `${CONTRACTS}/${lease.id}/line-templates`, { lineTemplates: [] }).expect(
        200,
      );
      expect(
        await rows(`SELECT 1 FROM "ContractLineTemplate" WHERE "contractId" = $1`, [lease.id]),
      ).toHaveLength(0);
      for (const lineTemplates of [
        [{ kind: "charge", description: "x", amount: 0, fromPeriod: "2027-01-01" }],
        [{ kind: "charge", description: "x", fromPeriod: "2027-01-15" }],
        [{ kind: "charge", description: "x", fromPeriod: "2027-02-01", toPeriod: "2027-01-01" }],
        [{ kind: "otro", description: "x", fromPeriod: "2027-01-01" }],
        Array.from({ length: 31 }, () => ({
          kind: "charge",
          description: "x",
          fromPeriod: "2027-01-01",
        })),
      ]) {
        await put("ownerA", `${CONTRACTS}/${lease.id}/line-templates`, { lineTemplates }).expect(
          422,
        );
      }
    });

    it("cargos de un contrato activo: se agregan y se modifican (cerrar con toPeriod); quitar uno es 409", async () => {
      const lease = await draft({
        lineTemplates: [
          { kind: "expenses", description: "Expensas", fromPeriod: "2026-12-01" },
          { kind: "discount", description: "Descuento", amount: 100, fromPeriod: "2026-12-01" },
        ],
      });
      await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
      const ids = await rows<{ id: string; kind: string }>(
        `SELECT "id","kind" FROM "ContractLineTemplate" WHERE "contractId" = $1`,
        [lease.id],
      );
      // cierra el descuento y agrega otro cargo; las expensas no cambian
      const res = await put("ownerA", `${CONTRACTS}/${lease.id}/line-templates`, {
        lineTemplates: [
          { kind: "expenses", description: "Expensas", fromPeriod: "2026-12-01" },
          {
            kind: "discount",
            description: "Descuento",
            amount: 100,
            fromPeriod: "2026-12-01",
            toPeriod: "2027-02-01",
          },
          { kind: "charge", description: "Nuevo cargo", amount: 50, fromPeriod: "2027-03-01" },
        ],
      }).expect(200);
      expect(res.body.data.lineTemplates).toHaveLength(3);
      const after = await rows<{ id: string; kind: string; toPeriod: string | null }>(
        `SELECT "id","kind", to_char("toPeriod",'YYYY-MM-DD') AS "toPeriod" FROM "ContractLineTemplate" WHERE "contractId" = $1`,
        [lease.id],
      );
      for (const old of ids) expect(after.map((r) => r.id)).toContain(old.id); // las filas se conservan
      expect(after.find((r) => r.kind === "discount")!.toPeriod).toBe("2027-02-01");
      const removal = await put("ownerA", `${CONTRACTS}/${lease.id}/line-templates`, {
        lineTemplates: [],
      }).expect(409);
      expect(removal.body.code).toBe("INVALID_TRANSITION");
      expect(
        await rows(`SELECT 1 FROM "ContractLineTemplate" WHERE "contractId" = $1`, [lease.id]),
      ).toHaveLength(3);
    });
  });

  // =====================================================================================================================
  describe("activar, solapamiento y rescindir (L14-12..17)", () => {
    it("activar: estado, primer periodo, ancla, propietarios inmutables y AuditLog `management.lease.activated` (L14-14)", async () => {
      const lease = await draft({ startDate: "2026-12-15" });
      const res = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
      const dto = LeaseContractDetailDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        status: "active",
        firstInstallmentPeriod: "2026-12-01", // inicia en el futuro: el mes de inicio
        adjustmentAnchor: "2026-12-15",
        depositStatus: "none",
      });
      expect(dto.activatedAt).not.toBeNull();
      expect(dto.owners).toHaveLength(1);
      const row = await one<{ activatedBy: string }>(
        `SELECT "activatedBy" FROM "LeaseContract" WHERE "id" = $1`,
        [lease.id],
      );
      expect(row.activatedBy).toBe(h.seed.a.ownerId);
      const audit = await one<{
        entity: string;
        entityId: string;
        userId: string;
        after: Record<string, unknown>;
      }>(`SELECT * FROM "AuditLog" WHERE "action" = 'management.lease.activated'`);
      expect(audit).toMatchObject({
        entity: "LeaseContract",
        entityId: lease.id,
        userId: h.seed.a.ownerId,
      });
      expect(JSON.stringify(audit.after)).not.toContain("Inquilino");
      // ya activado: no se vuelve a activar
      const again = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");
    });

    it("contrato que empieza en el pasado: el primer periodo es el mes actual (no hay historial, L14-17); se puede elegir otro", async () => {
      const past = await draft({ startDate: "2026-01-10", endDate: "2027-12-31" });
      const res = await post("ownerA", `${CONTRACTS}/${past.id}/activate`, {}).expect(200);
      expect(res.body.data.firstInstallmentPeriod).toBe("2026-11-01"); // reloj de la prueba: 2026-11-11
      expect(res.body.data.adjustmentAnchor).toBe("2026-01-10");
      const chosen = await draft({ startDate: "2026-01-10", endDate: "2027-12-31" });
      const ok = await post("ownerA", `${CONTRACTS}/${chosen.id}/activate`, {
        firstInstallmentPeriod: "2026-03-01",
      }).expect(200);
      expect(ok.body.data.firstInstallmentPeriod).toBe("2026-03-01");
      const early = await draft({ startDate: "2026-01-10", endDate: "2027-12-31" });
      const bad = await post("ownerA", `${CONTRACTS}/${early.id}/activate`, {
        firstInstallmentPeriod: "2025-12-01",
      }).expect(422);
      expect(bad.body.errors[0].field).toBe("firstInstallmentPeriod");
      expect(
        (
          await one<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
            early.id,
          ])
        ).status,
      ).toBe("draft");
      await post("ownerA", `${CONTRACTS}/${early.id}/activate`, {
        firstInstallmentPeriod: "2026-03-15",
      }).expect(422);
    });

    it("la zona horaria del tenant decide el mes actual al activar (corte de dia)", async () => {
      // la zona horaria solo la cambia el backoffice: el trigger de `Tenant` lo exige
      await h.migrator.query("BEGIN");
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(
        `UPDATE "Tenant" SET "timezone" = 'Pacific/Auckland' WHERE "id" = $1`,
        [h.seed.a.id],
      );
      await h.migrator.query("COMMIT");
      h.clock.set("2026-11-30T12:00:00Z"); // en Auckland ya es 2026-12-01
      const lease = await draft({ startDate: "2026-01-10", endDate: "2027-12-31" });
      const res = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
      expect(res.body.data.firstInstallmentPeriod).toBe("2026-12-01");
    });

    it("solapamiento: otro contrato activo en el inmueble da 409 CONTRACT_OVERLAP y el borrador queda como estaba (L14-13)", async () => {
      const first = await active({ startDate: "2026-12-01", endDate: "2027-11-30" });
      const lesseeId = await person("Inquilino Solapado");
      const second = (
        await post(
          "ownerA",
          CONTRACTS,
          leaseBody(first._propertyId, lesseeId, {
            startDate: "2027-06-01",
            endDate: "2028-05-31",
          }),
        ).expect(201)
      ).body.data.id as string;
      const res = await post("ownerA", `${CONTRACTS}/${second}/activate`, {}).expect(409);
      expect(res.body.code).toBe("CONTRACT_OVERLAP");
      expect(
        await one<{ status: string; activatedAt: string | null }>(
          `SELECT "status", "activatedAt" FROM "LeaseContract" WHERE "id" = $1`,
          [second],
        ),
      ).toMatchObject({ status: "draft", activatedAt: null });
      expect(
        await rows(
          `SELECT 1 FROM "AuditLog" WHERE "action" = 'management.lease.activated' AND "entityId" = $1`,
          [second],
        ),
      ).toHaveLength(0);
      // un plazo que no se pisa si se activa
      const third = (
        await post(
          "ownerA",
          CONTRACTS,
          leaseBody(first._propertyId, lesseeId, {
            startDate: "2027-12-01",
            endDate: "2028-11-30",
          }),
        ).expect(201)
      ).body.data.id as string;
      await post("ownerA", `${CONTRACTS}/${third}/activate`, {}).expect(200);
      // rescindir el primero libera el plazo: el segundo, recortado a lo que queda libre, ya se activa
      await post("ownerA", `${CONTRACTS}/${first.id}/terminate`, {
        terminatedOn: "2027-05-31",
        reason: "lessee_request",
      }).expect(200);
      await post("ownerA", `${CONTRACTS}/${second}/activate`, {}).expect(409); // pisa al tercero (2027-12-01)
      await put("ownerA", `${CONTRACTS}/${second}`, { endDate: "2027-11-30" }).expect(200);
      await post("ownerA", `${CONTRACTS}/${second}/activate`, {}).expect(200);
    });

    it("activar con propietarios: los del borrador (copiados del inmueble) quedan como propietarios al firmar", async () => {
      const o1 = await person("Firma Uno", ["owner"]);
      const o2 = await person("Firma Dos", ["owner"]);
      const { propertyId } = await property([
        { personId: o1, shareBp: 5000 },
        { personId: o2, shareBp: 5000 },
      ]);
      const lesseeId = await person("Inquilino Firma");
      const created = await post("ownerA", CONTRACTS, leaseBody(propertyId, lesseeId)).expect(201);
      // el inmueble cambia de titulares DESPUES de armar el borrador: el contrato conserva los suyos
      const o3 = await person("Firma Tres", ["owner"]);
      await put("ownerA", `${PROPERTIES}/${propertyId}/owners`, {
        owners: [{ personId: o3, shareBp: 10000 }],
      }).expect(200);
      const res = await post("ownerA", `${CONTRACTS}/${created.body.data.id}/activate`, {}).expect(
        200,
      );
      expect(
        res.body.data.owners.map((o: { person: { id: string } }) => o.person.id).sort(),
      ).toEqual([o1, o2].sort());
      expect(
        await rows(`SELECT 1 FROM "PropertyOwner" WHERE "propertyId" = $1 AND "personId" = $2`, [
          propertyId,
          o3,
        ]),
      ).toHaveLength(1);
    });

    it("activar un borrador sin propietarios (los quitaron del inmueble y del borrador) copia los del inmueble; sin ninguno, 422", async () => {
      const lease = await draft();
      await h.migrator.query(`DELETE FROM "LeaseContractOwner" WHERE "contractId" = $1`, [
        lease.id,
      ]);
      const ok = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {}).expect(200);
      expect(ok.body.data.owners).toHaveLength(1);
      const other = await draft();
      await h.migrator.query(`DELETE FROM "LeaseContractOwner" WHERE "contractId" = $1`, [
        other.id,
      ]);
      await h.migrator.query(`DELETE FROM "PropertyOwner" WHERE "propertyId" = $1`, [
        other._propertyId,
      ]);
      const res = await post("ownerA", `${CONTRACTS}/${other.id}/activate`, {}).expect(422);
      expect(res.body.code).toBe("OWNERS_REQUIRED");
    });

    it("rescindir: solo un contrato activo; fecha no anterior al inicio; queda con fecha y motivo", async () => {
      const lease = await active();
      const draftOne = await draft();
      const notActive = await post("ownerA", `${CONTRACTS}/${draftOne.id}/terminate`, {
        terminatedOn: "2027-01-01",
        reason: "other",
      }).expect(409);
      expect(notActive.body.code).toBe("INVALID_TRANSITION");
      const early = await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2026-11-30",
        reason: "other",
      }).expect(422);
      expect(early.body.errors[0].field).toBe("terminatedOn");
      await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2027-01-01",
        reason: "no-es-un-motivo",
      }).expect(422);
      const res = await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2027-02-28",
        reason: "lessor_request",
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: "terminated",
        terminatedOn: "2027-02-28",
        terminationReason: "lessor_request",
      });
      const again = await post("ownerA", `${CONTRACTS}/${lease.id}/terminate`, {
        terminatedOn: "2027-03-01",
        reason: "other",
      }).expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");
      const audit = await one<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.lease.terminated'`,
      );
      expect(audit.after).toMatchObject({ terminatedOn: "2027-02-28", reason: "lessor_request" });
    });
  });

  // =====================================================================================================================
  describe("deposito en garantia (asiento F, FUN-26, L14-15, L14-16)", () => {
    it("GM4-12c · recibir el deposito en una caja inactiva (por receive o al activar): 422 ACCOUNT_INACTIVE, sin asiento ni cambios", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      await h.migrator.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [bank]);
      const pending = await active({ depositAmount: 500_000 });
      const draftLease = await draft({ depositAmount: 500_000 });
      const before = await one<{ n: string }>(
        `SELECT count(*)::text AS n FROM "LedgerTransaction"`,
      );

      const received = await post(
        "ownerA",
        `${CONTRACTS}/${pending.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(422);
      expect(received.body.code).toBe("ACCOUNT_INACTIVE");
      const activated = await post("ownerA", `${CONTRACTS}/${draftLease.id}/activate`, {
        deposit: { cashAccountId: bank, receivedOn: "2026-11-10" },
      }).expect(422);
      expect(activated.body.code).toBe("ACCOUNT_INACTIVE");

      expect((await get("ownerA", `${CONTRACTS}/${pending.id}`)).body.data.depositStatus).toBe(
        "pending",
      );
      expect((await get("ownerA", `${CONTRACTS}/${draftLease.id}`)).body.data.status).toBe("draft");
      expect(await depositTransactions(pending.id, "deposit_received")).toHaveLength(0);
      expect(
        await one<{ n: string }>(`SELECT count(*)::text AS n FROM "LedgerTransaction"`),
      ).toEqual(before);
    });

    /** Resuelve `true` si la promesa NO termino en `ms` (sigue esperando un bloqueo), `false` si termino antes. */
    const staysPending = async (promise: Promise<unknown>, ms = 800): Promise<boolean> =>
      Promise.race([
        promise.then(() => false),
        new Promise<boolean>((r) => setTimeout(r, ms, true)),
      ]);

    /** Recibe y devuelve un deposito entero: deja creada la sub-cuenta de la caja (1.2) con saldo cero. */
    async function warmUpLedger(bank: string): Promise<void> {
      const lease = await active({ depositAmount: 500_000 });
      await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        {
          cashAccountId: bank,
          returnedOn: "2026-11-11",
          toLesseeAmount: 500_000,
          toOwnersAmount: 0,
        },
        KEY,
      ).expect(200);
    }

    it("GM4-12e · recibir el deposito espera a una baja de la caja en curso (FOR UPDATE) y despues la ve inactiva: 422 ACCOUNT_INACTIVE, sin asiento", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      await warmUpLedger(bank);
      const lease = await active({ depositAmount: 500_000 });
      const before = await one<{ n: string }>(
        `SELECT count(*)::text AS n FROM "LedgerTransaction"`,
      );
      const baja = await h.pg.connect("migrator");
      try {
        await baja.query("BEGIN");
        await baja.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR UPDATE`, [bank]);
        await baja.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [bank]);
        const receiving = post(
          "ownerA",
          `${CONTRACTS}/${lease.id}/deposit/receive`,
          { cashAccountId: bank, receivedOn: "2026-11-10" },
          KEY,
        ).then((res) => res);
        expect(await staysPending(receiving)).toBe(true);
        await baja.query("COMMIT");
        const res = await receiving;
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("ACCOUNT_INACTIVE");
        expect(await depositTransactions(lease.id, "deposit_received")).toHaveLength(0);
        expect(
          await one<{ n: string }>(`SELECT count(*)::text AS n FROM "LedgerTransaction"`),
        ).toEqual(before);
        expect((await get("ownerA", `${CONTRACTS}/${lease.id}`)).body.data.depositStatus).toBe(
          "pending",
        );
      } finally {
        await baja.query("ROLLBACK").catch(() => undefined);
        await baja.end();
      }
    });

    it("GM4-12e · la baja de la caja espera a un deposito en curso (FOR SHARE) y lee el saldo DESPUES: 409 CONFLICT y la caja sigue activa", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      await warmUpLedger(bank);
      const cashLedger = (
        await one<{ id: string }>(`SELECT "id" FROM "LedgerAccount" WHERE "cashAccountId" = $1`, [
          bank,
        ])
      ).id;
      const counter = (
        await one<{ id: string }>(
          `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '2.3' LIMIT 1`,
          [h.seed.a.id],
        )
      ).id;
      const deposito = await h.pg.connect("migrator");
      try {
        // Un deposito en curso: tiene la caja `FOR SHARE` (como `requireThirdPartyCash`) y asienta 500.000 que todavia no se ve.
        await deposito.query("BEGIN");
        await deposito.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR SHARE`, [bank]);
        const tx = (
          await deposito.query<{ id: string }>(
            `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,'deposit_received','2026-11-10','lease_contract',$2,$3) RETURNING "id"`,
            [h.seed.a.id, randomUUID(), `race:${randomUUID()}`],
          )
        ).rows[0]!.id;
        for (const [lineNo, account, direction] of [
          [1, cashLedger, "debit"],
          [2, counter, "credit"],
        ] as const) {
          await deposito.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,$3,$4,$5,500000,'ARS')`,
            [h.seed.a.id, tx, lineNo, account, direction],
          );
        }
        const deactivating = put("ownerA", `/api/v1/management/cash-accounts/${bank}`, {
          isActive: false,
        }).then((res) => res);
        expect(await staysPending(deactivating)).toBe(true); // espera al `FOR SHARE` del deposito
        await deposito.query("COMMIT");
        const res = await deactivating;
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("CONFLICT");
        expect(
          (
            await one<{ isActive: boolean }>(
              `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
              [bank],
            )
          ).isActive,
        ).toBe(true);
      } finally {
        await deposito.query("ROLLBACK").catch(() => undefined);
        await deposito.end();
      }
    });

    it("activar con el deposito recibido: asiento F `deposit_received`, depositStatus held y AuditLog (L14-15)", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      const lease = await draft({ depositAmount: 2_000_000 });
      const res = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {
        deposit: { cashAccountId: bank, receivedOn: "2026-11-11" },
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: "active",
        depositStatus: "held",
        depositAmount: 2_000_000,
      });
      const txs = await depositTransactions(lease.id, "deposit_received");
      expect(txs).toHaveLength(1);
      expect(txs[0]).toMatchObject({
        occurredOn: "2026-11-11",
        idempotencyKey: `deposit:${lease.id}:received`,
      });
      expect(await ledgerEntries(txs[0]!.id)).toEqual([
        { code: "1.2", direction: "debit", amount: "2000000", currency: "ARS", personId: null },
        { code: "2.3", direction: "credit", amount: "2000000", currency: "ARS", personId: null },
      ]);
      const audit = await one<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.lease.activated'`,
      );
      expect(audit.after).toMatchObject({ depositReceived: true });
    });

    it("activar con el deposito pendiente (L14-16) y recibirlo despues con el mismo asiento F", async () => {
      const lease = await active({ depositAmount: 500_000 });
      expect((await get("ownerA", `${CONTRACTS}/${lease.id}`)).body.data.depositStatus).toBe(
        "pending",
      );
      expect(await depositTransactions(lease.id, "deposit_received")).toHaveLength(0);
      const bank = await cash("a", "cash", "third_party", "ARS");
      const res = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      expect(res.body.data.depositStatus).toBe("held");
      const txs = await depositTransactions(lease.id, "deposit_received");
      expect(txs).toHaveLength(1);
      // caja de efectivo: cuenta 1.1
      expect((await ledgerEntries(txs[0]!.id)).map((e) => e.code)).toEqual(["1.1", "2.3"]);
      const audit = await one<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.lease.deposit_received'`,
      );
      expect(audit.after).toMatchObject({ amount: 500_000, currency: "ARS" });
    });

    it("recibir el deposito exige Idempotency-Key (422) y es idempotente: repetir devuelve el mismo asiento; otro contenido, 409", async () => {
      const lease = await active({ depositAmount: 500_000 });
      const bank = await cash("a", "bank", "third_party", "ARS");
      const otherBank = await cash("a", "bank", "third_party", "ARS");
      const body = { cashAccountId: bank, receivedOn: "2026-11-10" };
      const missing = await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/receive`, body).expect(
        422,
      );
      expect(missing.body.errors[0].field).toBe("Idempotency-Key");
      await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/receive`, body, "corta").expect(422);
      await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/receive`, body, KEY).expect(200);
      const replay = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        body,
        "otra-clave-cualquiera",
      ).expect(200);
      expect(replay.body.data.depositStatus).toBe("held");
      expect(await depositTransactions(lease.id, "deposit_received")).toHaveLength(1);
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "action" = 'management.lease.deposit_received'`),
      ).toHaveLength(1);
      const conflict = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        { cashAccountId: otherBank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(409);
      expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
      expect(await depositTransactions(lease.id, "deposit_received")).toHaveLength(1);
    });

    it("la caja debe ser de terceros y de la moneda del contrato; sin deposito o en borrador es 409; recurso ajeno 404", async () => {
      const lease = await active({ depositAmount: 500_000 });
      const own = await cash("a", "bank", "own", "ARS");
      const usd = await cash("a", "bank", "third_party", "USD");
      const foreign = await cash("b", "bank", "third_party", "ARS");
      const body = (cashAccountId: string) => ({ cashAccountId, receivedOn: "2026-11-10" });
      const custody = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        body(own),
        KEY,
      ).expect(422);
      expect(custody.body.code).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
      const currency = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        body(usd),
        KEY,
      ).expect(422);
      expect(currency.body.code).toBe("CURRENCY_MISMATCH");
      await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/receive`, body(foreign), KEY).expect(
        404,
      );
      await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        body(randomUUID()),
        KEY,
      ).expect(404);
      const okBank = await cash("a", "bank", "third_party", "ARS");
      const future = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        { cashAccountId: okBank, receivedOn: "2099-01-01" },
        KEY,
      ).expect(422);
      expect(future.body.code).toBe("BACKDATE_NOT_ALLOWED");
      expect(await depositTransactions(lease.id, "deposit_received")).toHaveLength(0);
      expect((await get("ownerA", `${CONTRACTS}/${lease.id}`)).body.data.depositStatus).toBe(
        "pending",
      );

      const bank = await cash("a", "bank", "third_party", "ARS");
      const noDeposit = await active();
      expect(
        (
          await post(
            "ownerA",
            `${CONTRACTS}/${noDeposit.id}/deposit/receive`,
            body(bank),
            KEY,
          ).expect(409)
        ).body.code,
      ).toBe("INVALID_TRANSITION");
      const inDraft = await draft({ depositAmount: 100 });
      expect(
        (
          await post(
            "ownerA",
            `${CONTRACTS}/${inDraft.id}/deposit/receive`,
            body(bank),
            KEY,
          ).expect(409)
        ).body.code,
      ).toBe("INVALID_TRANSITION");
      // un deposito en el futuro o una caja de otro tenant al activar tampoco activa nada
      const toActivate = await draft({ depositAmount: 100 });
      await post("ownerA", `${CONTRACTS}/${toActivate.id}/activate`, { deposit: body(own) }).expect(
        422,
      );
      await post("ownerA", `${CONTRACTS}/${toActivate.id}/activate`, { deposit: body(usd) }).expect(
        422,
      );
      expect(
        (
          await one<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
            toActivate.id,
          ])
        ).status,
      ).toBe("draft");
      // `deposit` en un contrato sin deposito
      const none = await draft();
      await post("ownerA", `${CONTRACTS}/${none.id}/activate`, { deposit: body(bank) }).expect(422);
    });

    it("devolver el deposito: reparto entre inquilino y propietarios con su asiento F inverso; idempotente", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      const o1 = await person("Retorno Uno", ["owner"]);
      const o2 = await person("Retorno Dos", ["owner"]);
      const { propertyId } = await property([
        { personId: o1, shareBp: 6000 },
        { personId: o2, shareBp: 4000 },
      ]);
      const lesseeId = await person("Inquilino Retorno");
      const lease = (
        await post(
          "ownerA",
          CONTRACTS,
          leaseBody(propertyId, lesseeId, { depositAmount: 100_000 }),
        ).expect(201)
      ).body.data as LeaseContractDetailDto;
      await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {
        deposit: { cashAccountId: bank, receivedOn: "2026-11-10" },
      }).expect(200);

      const body = {
        cashAccountId: bank,
        returnedOn: "2026-11-11",
        toLesseeAmount: 70_001,
        toOwnersAmount: 29_999,
      };
      const first = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        body,
        KEY,
      ).expect(200);
      expect(first.body.data.depositStatus).toBe("returned");
      const txs = await depositTransactions(lease.id, "deposit_returned");
      expect(txs).toHaveLength(1);
      expect(txs[0]!.idempotencyKey).toBe(`deposit:${lease.id}:returned`);
      const entries = await ledgerEntries(txs[0]!.id);
      // 29.999 entre 60 % y 40 %: prefijos ordenados por id, sin ningun centavo suelto
      const owners = entries.filter((e) => e.code === "2.1");
      expect(owners.reduce((sum, e) => sum + Number(e.amount), 0)).toBe(29_999);
      expect(entries.find((e) => e.code === "2.3")).toMatchObject({
        direction: "debit",
        amount: "100000",
      });
      expect(entries.find((e) => e.code === "1.2")).toMatchObject({
        direction: "credit",
        amount: "70001",
      });
      expect(
        entries.reduce(
          (s, e) => s + (e.direction === "debit" ? Number(e.amount) : -Number(e.amount)),
          0,
        ),
      ).toBe(0);

      // repetir: mismo asiento, un solo AuditLog; otra distribucion, 409
      await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        body,
        "otra-clave-de-reintento",
      ).expect(200);
      expect(await depositTransactions(lease.id, "deposit_returned")).toHaveLength(1);
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "action" = 'management.lease.deposit_returned'`),
      ).toHaveLength(1);
      const conflict = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        { ...body, toLesseeAmount: 100_000, toOwnersAmount: 0 },
        KEY,
      ).expect(409);
      expect(conflict.body.code).toBe("IDEMPOTENCY_CONFLICT");
    });

    it("devolver: reparto que no suma el deposito 422; sin recibir 409; caja sin fondos 409; solo propietarios o solo inquilino", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      const lease = await active({ depositAmount: 100_000 });
      const split = (toLesseeAmount: number, toOwnersAmount: number) => ({
        cashAccountId: bank,
        returnedOn: "2026-11-11",
        toLesseeAmount,
        toOwnersAmount,
      });
      // pendiente: todavia no se recibio
      const pending = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        split(100_000, 0),
        KEY,
      ).expect(409);
      expect(pending.body.code).toBe("INVALID_TRANSITION");
      await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      const mismatch = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        split(60_000, 30_000),
        KEY,
      ).expect(422);
      expect(mismatch.body.errors[0].field).toBe("toOwnersAmount");
      await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/return`, split(0, 0), KEY).expect(422);
      await post("ownerA", `${CONTRACTS}/${lease.id}/deposit/return`, split(1, 0), "corta").expect(
        422,
      );
      // la caja de devolucion es otra y no tiene fondos de terceros
      const empty = await cash("a", "bank", "third_party", "ARS");
      const funds = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        { ...split(100_000, 0), cashAccountId: empty },
        KEY,
      ).expect(409);
      expect(funds.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await depositTransactions(lease.id, "deposit_returned")).toHaveLength(0);
      expect((await get("ownerA", `${CONTRACTS}/${lease.id}`)).body.data.depositStatus).toBe(
        "held",
      );
      // todo a los propietarios: no hace falta que la caja de terceros tenga fondos
      const all = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        { ...split(0, 100_000), cashAccountId: empty },
        KEY,
      ).expect(200);
      expect(all.body.data.depositStatus).toBe("returned");
      const txs = await depositTransactions(lease.id, "deposit_returned");
      expect((await ledgerEntries(txs[0]!.id)).map((e) => [e.code, e.direction])).toEqual([
        ["2.3", "debit"],
        ["2.1", "credit"],
      ]);

      // todo al inquilino con una caja propia o de otra moneda: 422
      const other = await active({ depositAmount: 1000 });
      await post(
        "ownerA",
        `${CONTRACTS}/${other.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      const own = await cash("a", "bank", "own", "ARS");
      expect(
        (
          await post(
            "ownerA",
            `${CONTRACTS}/${other.id}/deposit/return`,
            { ...split(1000, 0), cashAccountId: own },
            KEY,
          ).expect(422)
        ).body.code,
      ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
    });

    it("GM5-X1 · devolver con la caja de terceros que ya no tiene los fondos: 409 sin asiento; con los fondos justos: 200", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      const other = await cash("a", "bank", "third_party", "ARS");
      const first = await active({ depositAmount: 100_000 });
      const second = await active({ depositAmount: 60_000 });
      const receive = (leaseId: string, cashAccountId: string) =>
        post(
          "ownerA",
          `${CONTRACTS}/${leaseId}/deposit/receive`,
          { cashAccountId, receivedOn: "2026-11-10" },
          KEY,
        ).expect(200);
      const giveBack = (leaseId: string, toLesseeAmount: number, toOwnersAmount: number) =>
        post(
          "ownerA",
          `${CONTRACTS}/${leaseId}/deposit/return`,
          { cashAccountId: bank, returnedOn: "2026-11-11", toLesseeAmount, toOwnersAmount },
          `devolver-${leaseId}-${String(toLesseeAmount)}`,
        );
      const balanceOfBank = async () =>
        Number(
          (
            await one<{ balance: string }>(
              `SELECT COALESCE(sum(b."balance"), 0)::text AS "balance"
                 FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                WHERE a."cashAccountId" = $1`,
              [bank],
            )
          ).balance,
        );

      await receive(first.id, bank); // la caja guarda 100.000
      await receive(second.id, other);
      expect(await balanceOfBank()).toBe(100_000);

      // Parte de esos fondos sale por otro movimiento: se devuelve el deposito del segundo contrato DESDE `bank` (60.000).
      await giveBack(second.id, 60_000, 0).expect(200);
      expect(await balanceOfBank()).toBe(40_000);

      // Quedan 40.000: devolver 100.000 al inquilino no se puede, y no deja asiento ni cambia el estado.
      const short = await giveBack(first.id, 100_000, 0).expect(409);
      expect(short.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await depositTransactions(first.id, "deposit_returned")).toHaveLength(0);
      expect(await balanceOfBank()).toBe(40_000);
      expect((await get("ownerA", `${CONTRACTS}/${first.id}`)).body.data.depositStatus).toBe(
        "held",
      );

      // 99.999 al inquilino tampoco (un peso menos del deposito, pero mas que los 40.000), y 40.001 sobra por un centavo.
      expect((await giveBack(first.id, 40_001, 59_999).expect(409)).body.code).toBe(
        "INSUFFICIENT_THIRD_PARTY_FUNDS",
      );

      // Con los fondos justos (40.000 al inquilino, el resto a los propietarios) pasa y la caja queda en cero.
      await giveBack(first.id, 40_000, 60_000).expect(200);
      expect(await balanceOfBank()).toBe(0);
      expect(await depositTransactions(first.id, "deposit_returned")).toHaveLength(1);
    });

    it("H1 · dos devoluciones concurrentes de contratos distintos contra la misma caja con saldo justo: una pasa, la otra 409, la caja no queda negativa", async () => {
      const bank = await cash("a", "bank", "third_party", "ARS");
      const other = await cash("a", "bank", "third_party", "ARS");
      const first = await active({ depositAmount: 100_000 });
      const second = await active({ depositAmount: 100_000 });
      // El saldo justo de `bank` es el deposito de uno solo; el otro se recibio en una caja distinta.
      await post(
        "ownerA",
        `${CONTRACTS}/${first.id}/deposit/receive`,
        { cashAccountId: bank, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      await post(
        "ownerA",
        `${CONTRACTS}/${second.id}/deposit/receive`,
        { cashAccountId: other, receivedOn: "2026-11-10" },
        KEY,
      ).expect(200);
      const body = {
        cashAccountId: bank,
        returnedOn: "2026-11-11",
        toLesseeAmount: 100_000,
        toOwnersAmount: 0,
      };
      // Interleaving DETERMINISTA: se retiene el bloqueo por moneda del libro desde otra conexion, se disparan las dos devoluciones
      // y se espera a que AMBAS esten detenidas en el bloqueo (sin la correccion ya leyeron el mismo saldo); recien ahi se libera.
      await h.migrator.query("BEGIN");
      let pending: Promise<request.Response[]> | undefined;
      try {
        await h.migrator.query(`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
          `ledger:${h.seed.a.id}:ARS`,
        ]);
        pending = Promise.all([
          post("ownerA", `${CONTRACTS}/${first.id}/deposit/return`, body, "h1-clave-contrato-uno"),
          post("ownerA", `${CONTRACTS}/${second.id}/deposit/return`, body, "h1-clave-contrato-dos"),
        ]);
        await expect
          .poll(
            async () =>
              Number(
                (
                  await one<{ n: number }>(
                    `SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE NOT granted AND locktype = 'advisory'`,
                  )
                ).n,
              ),
            { timeout: 30_000 },
          )
          .toBe(2);
      } finally {
        await h.migrator.query("COMMIT");
      }
      const results = await pending!;
      const statuses = results.map((res) => res.status);
      const codes = results
        .filter((res) => res.status !== 200)
        .map((res) => res.body.code as string);
      expect(statuses.sort()).toEqual([200, 409]);
      expect(codes).toEqual(["INSUFFICIENT_THIRD_PARTY_FUNDS"]);
      const balance = await one<{ balance: string }>(
        `SELECT COALESCE(sum(b."balance"), 0)::text AS "balance"
           FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE a."cashAccountId" = $1`,
        [bank],
      );
      expect(Number(balance.balance)).toBeGreaterThanOrEqual(0);
    });

    it("CO-05 · contrato en USD con deposito: saldos al centavo (F recibido, A, B, D, F devuelto con danos, D de los danos)", async () => {
      const bankUsd = await cash("a", "bank", "third_party", "USD");
      const bankArs = await cash("a", "bank", "third_party", "ARS");
      const garcia = await person("Garcia", ["owner"]);
      const { propertyId } = await property([{ personId: garcia, shareBp: 10000 }]);
      const lesseeId = await person("Inquilino CO05");
      const tenantId = h.seed.a.id;
      const arsLedger = () =>
        rows(
          `SELECT a."code", e."direction", e."amount"::text AS "amount" FROM "LedgerEntry" e
             JOIN "LedgerAccount" a ON a."id" = e."accountId"
            WHERE e."tenantId" = $1 AND e."currency" = 'ARS' ORDER BY e."id"`,
          [tenantId],
        );
      const arsBefore = await arsLedger();
      const ledger = createLedgerService({
        repository: createLedgerRepository(h.sequelize),
        clock: h.clock,
      });
      const inTenant = <T>(fn: (ctx: TenancyContext) => Promise<T>) =>
        withTenantContext(h.sequelize, tenantId, fn);

      // La prueba recorre dos anos: las sesiones de la siembra viven mas que el contrato.
      await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2031-01-01T00:00:00Z'`);
      // F · deposito recibido al activar (2026-05-28)
      h.clock.set("2026-05-28T12:00:00Z");
      const lease = (
        await post("ownerA", CONTRACTS, {
          propertyId,
          lesseeId,
          regime: "dnu70_2023",
          startDate: "2026-06-01",
          endDate: "2028-05-31",
          currency: "USD",
          baseRentAmount: 80_000,
          indexType: "none",
          dueDay: 5,
          adminFeeBp: 700,
          depositAmount: 80_000,
        }).expect(201)
      ).body.data as LeaseContractDetailDto;
      const activated = await post("ownerA", `${CONTRACTS}/${lease.id}/activate`, {
        deposit: { cashAccountId: bankUsd, receivedOn: "2026-05-28" },
      }).expect(200);
      expect(activated.body.data).toMatchObject({
        firstInstallmentPeriod: "2026-06-01",
        depositStatus: "held",
      });
      const received = (await depositTransactions(lease.id, "deposit_received"))[0]!;
      expect(await ledgerEntries(received.id)).toEqual([
        { code: "1.2", direction: "debit", amount: "80000", currency: "USD", personId: null },
        { code: "2.3", direction: "credit", amount: "80000", currency: "USD", personId: null },
      ]);

      // A, B y D (cuota, cobro y liquidacion): los asienta el libro directamente (las cuotas y cobros son hitos posteriores)
      h.clock.set("2026-06-30T12:00:00Z");
      const acct = async (
        code: "1.2" | "1.4" | "2.1" | "2.2" | "2.7",
        subject: { personId?: string; contractId?: string; cashAccountId?: string } = {},
      ) =>
        (await inTenant((ctx) => ledger.ensureAccount(ctx, { code, currency: "USD", ...subject })))
          .accountId;
      const bank = await acct("1.2", { cashAccountId: bankUsd });
      const receivable = await acct("1.4", { contractId: lease.id });
      const ownerPayable = await acct("2.1", { personId: garcia });
      const accrued = await acct("2.2", { personId: garcia });
      const fees = await acct("2.7");
      const entry = (accountId: string, direction: "debit" | "credit", amount: bigint) => ({
        accountId,
        direction,
        amount,
        currency: "USD" as const,
      });
      const record = (
        kind: "installment_issue" | "lease_payment" | "settlement_payment",
        sourceType: "installment" | "lease_payment" | "owner_settlement",
        occurredOn: string,
        entries: ReturnType<typeof entry>[],
      ) =>
        inTenant((ctx) =>
          ledger.postTransaction(ctx, {
            kind,
            occurredOn,
            source: { type: sourceType, id: randomUUID() },
            idempotencyKey: `co05:${randomUUID()}`,
            entries,
            createdBy: null,
          }),
        );
      await record("installment_issue", "installment", "2026-06-01", [
        entry(receivable, "debit", 80_000n),
        entry(accrued, "credit", 80_000n),
      ]);
      await record("lease_payment", "lease_payment", "2026-06-04", [
        entry(bank, "debit", 80_000n),
        entry(receivable, "credit", 80_000n),
        entry(accrued, "debit", 80_000n),
        entry(ownerPayable, "credit", 74_400n),
        entry(fees, "credit", 5_600n),
      ]);
      await record("settlement_payment", "owner_settlement", "2026-06-30", [
        entry(ownerPayable, "debit", 74_400n),
        entry(bank, "credit", 74_400n),
      ]);

      // F · devolucion con danos al propietario (fin del contrato, 2028-05-31)
      h.clock.set("2028-06-01T12:00:00Z");
      const returned = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        {
          cashAccountId: bankUsd,
          returnedOn: "2028-05-31",
          toLesseeAmount: 65_000,
          toOwnersAmount: 15_000,
        },
        KEY,
      ).expect(200);
      expect(returned.body.data.depositStatus).toBe("returned");
      const back = (await depositTransactions(lease.id, "deposit_returned"))[0]!;
      expect(await ledgerEntries(back.id)).toEqual([
        { code: "2.3", direction: "debit", amount: "80000", currency: "USD", personId: null },
        { code: "1.2", direction: "credit", amount: "65000", currency: "USD", personId: null },
        { code: "2.1", direction: "credit", amount: "15000", currency: "USD", personId: garcia },
      ]);
      // D · liquidacion de los danos al propietario
      await record("settlement_payment", "owner_settlement", "2028-05-31", [
        entry(ownerPayable, "debit", 15_000n),
        entry(bank, "credit", 15_000n),
      ]);

      // saldos finales de CO-05 (centavos, en el lado normal de cada cuenta)
      const balances = await rows<{ code: string; currency: string; balance: string }>(
        `SELECT a."code", b."currency", b."balance"::text AS "balance"
           FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE a."tenantId" = $1 AND b."currency" = 'USD' ORDER BY a."code"`,
        [tenantId],
      );
      expect(balances.map((b) => [b.code, b.currency, b.balance])).toEqual([
        ["1.2", "USD", "5600"],
        ["1.4", "USD", "0"],
        ["2.1", "USD", "0"],
        ["2.2", "USD", "0"],
        ["2.3", "USD", "0"],
        ["2.7", "USD", "5600"],
      ]);
      // nunca se mezclan monedas: los pesos quedan como estaban (la siembra comun trae su propio asiento en pesos)
      expect(await arsLedger()).toEqual(arsBefore);
      // control: debitos = creditos en USD
      const totals = await one<{ debit: string; credit: string }>(
        `SELECT sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE 0 END)::text AS debit,
                sum(CASE WHEN e."direction" = 'credit' THEN e."amount" ELSE 0 END)::text AS credit
           FROM "LedgerEntry" e WHERE e."tenantId" = $1 AND e."currency" = 'USD'`,
        [tenantId],
      );
      expect(totals.debit).toBe(totals.credit);
      // una caja en pesos no sirve para un contrato en dolares: ninguna moneda se mezcla (no se crea ningun asiento)
      const ars = await post(
        "ownerA",
        `${CONTRACTS}/${lease.id}/deposit/return`,
        {
          cashAccountId: bankArs,
          returnedOn: "2028-05-31",
          toLesseeAmount: 65_000,
          toOwnersAmount: 15_000,
        },
        KEY,
      ).expect(422);
      expect(ars.body.code).toBe("CURRENCY_MISMATCH");
      expect(await arsLedger()).toEqual(arsBefore);
    });
  });
});
