import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  CashAccountDtoSchema,
  CashAccountListDtoSchema,
  CashMovementListDtoSchema,
  apiSuccessSchema,
  type CashAccountDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement, type TenantKey } from "./installments-fixtures.js";

/**
 * Modulo `cash` (GM4-03, D47): `GET /cash-accounts`, `POST /cash-accounts`, `PUT /cash-accounts/:id` y
 * `GET /cash-accounts/:id/movements`. Postgres real con RLS y dos tenants (A y B). Cubre FUN-23 (cajas), SEC-29 (parcial: la caja
 * de otro tenant es 404 y no cambia), D48 O-7 (cuenta `1.1`/`1.2`/`1.3` por clase y custodia) y O-45 (nombre repetido o desactivar
 * con saldo: 409 `CONFLICT`). El saldo y los movimientos se siembran como `migrator` (el cobro es de GM4-04); las aserciones usan
 * siempre la API. El aislamiento generico (SEC-01) lo repite la suite de `test/isolation`.
 */

const CASH = "/api/v1/management/cash-accounts";

describe("gestion · cajas y bancos (GM4-03)", () => {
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
    await enableManagement(h, "a");
    await enableManagement(h, "b");
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);
  const put = (as: As, url: string, body: object = {}) =>
    request(app).put(url).set(w.as(as)).send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];

  const body = (over: Record<string, unknown> = {}) => ({
    name: `Caja ${randomUUID().slice(0, 8)}`,
    kind: "cash",
    custody: "own",
    currency: "ARS",
    ...over,
  });

  async function create(as: As, over: Record<string, unknown> = {}): Promise<CashAccountDto> {
    const res = await post(as, CASH, body(over));
    expect(res.status).toBe(201);
    return apiSuccessSchema(CashAccountDtoSchema).parse(res.body).data as CashAccountDto;
  }

  /** Cuenta del libro de la caja (la crea el alta). */
  const ledgerAccountOf = async (cashId: string) =>
    (
      await rows<{ id: string; code: string; currency: string }>(
        `SELECT "id","code","currency" FROM "LedgerAccount" WHERE "cashAccountId" = $1`,
        [cashId],
      )
    )[0];

  /**
   * Un asiento balanceado entre la caja y la cuenta de ingresos `4.1` (un cobro sembrado): `direction` es el de la CAJA. Todo en UNA
   * transaccion: el disparador de sellado exige que asiento y movimientos nazcan juntos.
   */
  async function seedMovement(
    tenant: TenantKey,
    cashId: string,
    direction: "debit" | "credit",
    amount: number,
    occurredOn = "2026-11-10",
  ): Promise<string> {
    const tenantId = h.seed[tenant].id;
    const cashAccount = (await ledgerAccountOf(cashId))!;
    const { migrator } = h;
    await migrator.query(
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'4.1','income','credit',$2) ON CONFLICT DO NOTHING`,
      [tenantId, cashAccount.currency],
    );
    const income = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1' AND "currency" = $2`,
        [tenantId, cashAccount.currency],
      )
    ).rows[0]!.id;
    await migrator.query("BEGIN");
    try {
      const transactionId = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
           VALUES ($1,'lease_payment',$2::date,'lease_payment',$3,$4) RETURNING "id"`,
          [tenantId, occurredOn, randomUUID(), `cash-test:${randomUUID()}`],
        )
      ).rows[0]!.id;
      const other = direction === "debit" ? "credit" : "debit";
      for (const [lineNo, account, dir] of [
        [1, cashAccount.id, direction],
        [2, income, other],
      ] as const) {
        await migrator.query(
          `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [tenantId, transactionId, lineNo, account, dir, amount, cashAccount.currency],
        );
      }
      await migrator.query("COMMIT");
      return transactionId;
    } catch (error) {
      await migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  const audit = (entityId: string) =>
    rows<{ action: string; userId: string; before: unknown; after: unknown }>(
      `SELECT "action","userId","before","after" FROM "AuditLog" WHERE "entity" = 'CashAccount' AND "entityId" = $1 ORDER BY "createdAt"`,
      [entityId],
    );

  describe("POST /cash-accounts", () => {
    it("crea la caja con su cuenta del libro segun clase y custodia (1.1, 1.2, 1.3) y saldo cero", async () => {
      const cases = [
        { kind: "cash", custody: "own", code: "1.1" },
        { kind: "cash", custody: "third_party", code: "1.1" },
        { kind: "bank", custody: "third_party", code: "1.2" },
        { kind: "bank", custody: "own", code: "1.3" },
      ] as const;
      for (const c of cases) {
        const dto = await create("ownerA", { kind: c.kind, custody: c.custody });
        expect(dto).toMatchObject({
          kind: c.kind,
          custody: c.custody,
          currency: "ARS",
          isActive: true,
          ledgerAccountCode: c.code,
          balance: 0,
          bankName: null,
          accountLast4: null,
        });
        expect(await ledgerAccountOf(dto.id)).toMatchObject({ code: c.code, currency: "ARS" });
        expect(dto).not.toHaveProperty("tenantId");
      }
    });

    it("guarda banco y ultimos 4 digitos, y crea en dolares", async () => {
      const dto = await create("adminA", {
        kind: "bank",
        custody: "own",
        currency: "USD",
        bankName: "Banco de Prueba",
        accountLast4: "1234",
      });
      expect(dto).toMatchObject({
        currency: "USD",
        bankName: "Banco de Prueba",
        accountLast4: "1234",
      });
      expect(await ledgerAccountOf(dto.id)).toMatchObject({ code: "1.3", currency: "USD" });
    });

    it("deja AuditLog del alta sin datos personales (ni nombre, ni banco, ni digitos)", async () => {
      const dto = await create("ownerA", {
        name: "Caja de Maria Gomez",
        kind: "bank",
        custody: "third_party",
        bankName: "Banco Personal",
        accountLast4: "9876",
      });
      const entries = await audit(dto.id);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.action).toBe("management.cash_account.created");
      expect(entries[0]!.userId).toBe(w.userId.ownerA);
      const text = JSON.stringify(entries[0]);
      for (const secret of ["Maria", "Gomez", "Banco Personal", "9876"]) {
        expect(text).not.toContain(secret);
      }
    });

    it("409 CONFLICT por nombre activo repetido; en otro tenant o tras desactivar la otra si se puede", async () => {
      const first = await create("ownerA", { name: "Caja Principal" });
      const dup = await post("ownerA", CASH, body({ name: "Caja Principal", kind: "bank" }));
      expect(dup.status).toBe(409);
      expect(ApiErrorResponseSchema.parse(dup.body).code).toBe("CONFLICT");
      expect(
        await rows(
          `SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1 AND "name" = 'Caja Principal'`,
          [h.seed.a.id],
        ),
      ).toHaveLength(1);

      expect((await post("ownerB", CASH, body({ name: "Caja Principal" }))).status).toBe(201);

      expect((await put("ownerA", `${CASH}/${first.id}`, { isActive: false })).status).toBe(200);
      expect((await post("ownerA", CASH, body({ name: "Caja Principal" }))).status).toBe(201);
    });

    it("422 con datos invalidos y sin escribir nada", async () => {
      const before = await rows(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [h.seed.a.id]);
      for (const bad of [
        body({ name: "" }),
        body({ kind: "wallet" }),
        body({ custody: "other" }),
        body({ currency: "EUR" }),
        body({ accountLast4: "12345" }),
        { name: "Sin campos" },
      ]) {
        expect((await post("ownerA", CASH, bad)).status).toBe(422);
      }
      expect(
        await rows(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [h.seed.a.id]),
      ).toHaveLength(before.length);
    });

    it("ignora un tenantId del body: la caja nace en el tenant de la sesion", async () => {
      const res = await post("ownerA", CASH, { ...body(), tenantId: h.seed.b.id });
      expect(res.status).toBe(201);
      const id = (res.body as { data: { id: string } }).data.id;
      const [row] = await rows<{ tenantId: string }>(
        `SELECT "tenantId" FROM "CashAccount" WHERE "id" = $1`,
        [id],
      );
      expect(row!.tenantId).toBe(h.seed.a.id);
    });

    it("401 sin sesion y 403 para el agente", async () => {
      expect((await request(app).post(CASH).send(body())).status).toBe(401);
      expect((await post("agentA", CASH, body())).status).toBe(403);
    });
  });

  describe("GET /cash-accounts", () => {
    it("lista las cajas con su saldo (puede ser negativo) y nada del otro tenant", async () => {
      const a1 = await create("ownerA", { name: "Efectivo" });
      const a2 = await create("ownerA", {
        name: "Banco Terceros",
        kind: "bank",
        custody: "third_party",
      });
      const a3 = await create("ownerA", { name: "Banco Propio", kind: "bank", custody: "own" });
      const b1 = await create("ownerB", { name: "Caja B" });
      await seedMovement("a", a1.id, "debit", 150000);
      await seedMovement("a", a1.id, "debit", 25000);
      await seedMovement("a", a1.id, "credit", 10000);
      await seedMovement("a", a3.id, "credit", 5000);
      await seedMovement("b", b1.id, "debit", 999);

      const res = await get("adminA", CASH);
      expect(res.status).toBe(200);
      const list = apiSuccessSchema(CashAccountListDtoSchema).parse(res.body).data!;
      const byId = new Map(list.map((c) => [c.id, c]));
      expect(byId.get(a1.id)!.balance).toBe(165000);
      expect(byId.get(a2.id)!.balance).toBe(0);
      expect(byId.get(a3.id)!.balance).toBe(-5000);
      expect(byId.has(b1.id)).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain("Caja B");
    });

    it("las inactivas siguen en la lista, despues de las activas", async () => {
      const first = await create("ownerA", { name: "Aaa" });
      await create("ownerA", { name: "Zzz" });
      await put("ownerA", `${CASH}/${first.id}`, { isActive: false });
      const list = apiSuccessSchema(CashAccountListDtoSchema).parse(
        (await get("ownerA", CASH)).body,
      ).data!;
      // La siembra comun ya deja una caja activa por tenant: solo se comparan las de la prueba.
      const mine = list.filter((c) => c.name === "Aaa" || c.name === "Zzz");
      expect(mine.map((c) => [c.name, c.isActive])).toEqual([
        ["Zzz", true],
        ["Aaa", false],
      ]);
      expect(list.at(-1)?.name).toBe("Aaa");
    });

    it("401 sin sesion", async () => {
      expect((await request(app).get(CASH)).status).toBe(401);
    });

    // --- GM4-03b (D48 O-47) ---
    const setAgentsCanCollect = async (tenant: "a" | "b", value: boolean) => {
      await h.migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId","agentsCanCollect") VALUES ($1, $2)
         ON CONFLICT ("tenantId") DO UPDATE SET "agentsCanCollect" = $2`,
        [h.seed[tenant].id, value],
      );
    };

    it("O-47: el agente sin `agentsCanCollect` recibe 403 FORBIDDEN (con o sin fila de ajustes), no las cajas", async () => {
      const cash = await create("ownerA", { name: "Efectivo" });
      let res = await get("agentA", CASH);
      expect(res.status).toBe(403);
      expect(ApiErrorResponseSchema.parse(res.body).code).toBe("FORBIDDEN");
      expect(JSON.stringify(res.body)).not.toContain(cash.id);
      await setAgentsCanCollect("a", false);
      res = await get("agentA", CASH);
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain(cash.id);
    });

    it("O-47: el agente con `agentsCanCollect` recibe 200 solo con las cajas activas (contrato validado) y de su tenant", async () => {
      const act = await create("ownerA", { name: "Efectivo" });
      const bank = await create("ownerA", { name: "Banco", kind: "bank" });
      const off = await create("ownerA", { name: "Vieja" });
      expect((await put("ownerA", `${CASH}/${off.id}`, { isActive: false })).status).toBe(200);
      await create("ownerB", { name: "Caja B" });
      await setAgentsCanCollect("a", true);
      const res = await get("agentA", CASH);
      expect(res.status).toBe(200);
      const list = apiSuccessSchema(CashAccountListDtoSchema).parse(res.body).data;
      const ids = list.map((c) => c.id);
      expect(ids).toEqual(expect.arrayContaining([act.id, bank.id]));
      expect(ids).not.toContain(off.id);
      expect(list.every((c) => c.isActive)).toBe(true);
      // las mismas activas que ve el dueño (sin las inactivas)
      const ownerList = apiSuccessSchema(CashAccountListDtoSchema).parse(
        (await get("ownerA", CASH)).body,
      ).data;
      expect([...ids].sort()).toEqual(
        ownerList
          .filter((c) => c.isActive)
          .map((c) => c.id)
          .sort(),
      );
      expect(JSON.stringify(res.body)).not.toContain("Caja B");
    });

    it("O-47: con la opcion activa, owner y admin siguen viendo todas (tambien las inactivas) y la opcion de A no abre a B", async () => {
      const act = await create("ownerA", { name: "Efectivo" });
      const off = await create("ownerA", { name: "Vieja" });
      await put("ownerA", `${CASH}/${off.id}`, { isActive: false });
      await setAgentsCanCollect("a", true);
      for (const as of ["ownerA", "adminA"] as const) {
        const res = await get(as, CASH);
        expect(res.status).toBe(200);
        const ids = apiSuccessSchema(CashAccountListDtoSchema)
          .parse(res.body)
          .data.map((c) => c.id);
        expect(ids).toEqual(expect.arrayContaining([act.id, off.id]));
      }
    });

    it("O-47: el resto de las rutas de cajas sigue siendo de owner y admin aunque el agente pueda cobrar", async () => {
      const cash = await create("ownerA", { name: "Efectivo" });
      await setAgentsCanCollect("a", true);
      expect((await post("agentA", CASH, body())).status).toBe(403);
      expect((await put("agentA", `${CASH}/${cash.id}`, { name: "Otro" })).status).toBe(403);
      expect((await get("agentA", `${CASH}/${cash.id}/movements`)).status).toBe(403);
    });
    // --- fin GM4-03b ---
  });

  describe("PUT /cash-accounts/:id", () => {
    it("renombra, devuelve el saldo y deja AuditLog sin el nombre", async () => {
      const dto = await create("ownerA", { name: "Nombre Viejo" });
      await seedMovement("a", dto.id, "debit", 4200);
      const res = await put("adminA", `${CASH}/${dto.id}`, { name: "Nombre de Maria Perez" });
      expect(res.status).toBe(200);
      const out = apiSuccessSchema(CashAccountDtoSchema).parse(res.body).data!;
      expect(out).toMatchObject({
        id: dto.id,
        name: "Nombre de Maria Perez",
        balance: 4200,
        isActive: true,
      });
      const entries = await audit(dto.id);
      expect(entries.map((e) => e.action)).toEqual([
        "management.cash_account.created",
        "management.cash_account.updated",
      ]);
      expect(entries[1]!.userId).toBe(w.userId.adminA);
      expect(JSON.stringify(entries[1])).not.toContain("Maria");
    });

    it("409 CONFLICT al renombrar con el nombre de otra caja activa; el mismo nombre no es conflicto", async () => {
      const one = await create("ownerA", { name: "Uno" });
      await create("ownerA", { name: "Dos" });
      const clash = await put("ownerA", `${CASH}/${one.id}`, { name: "Dos" });
      expect(clash.status).toBe(409);
      expect(ApiErrorResponseSchema.parse(clash.body).code).toBe("CONFLICT");
      const same = await put("ownerA", `${CASH}/${one.id}`, { name: "Uno" });
      expect(same.status).toBe(200);
      expect(await audit(one.id)).toHaveLength(1); // sin cambios reales no se audita
    });

    it("409 CONFLICT al desactivar con saldo distinto de cero (positivo o negativo) y la caja queda activa", async () => {
      const positive = await create("ownerA", { name: "Con saldo" });
      const negative = await create("ownerA", { name: "Saldo negativo" });
      const usd = await create("ownerA", { name: "Dolares", currency: "USD" });
      await seedMovement("a", positive.id, "debit", 100);
      await seedMovement("a", negative.id, "credit", 100);
      await seedMovement("a", usd.id, "debit", 7);
      for (const cash of [positive, negative, usd]) {
        const res = await put("ownerA", `${CASH}/${cash.id}`, { isActive: false });
        expect(res.status).toBe(409);
        expect(ApiErrorResponseSchema.parse(res.body).code).toBe("CONFLICT");
        const [row] = await rows<{ isActive: boolean }>(
          `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
          [cash.id],
        );
        expect(row!.isActive).toBe(true);
        expect(await audit(cash.id)).toHaveLength(1);
      }
    });

    it("desactiva una caja en cero (tambien tras un cobro y su reversa) y la reactiva", async () => {
      const dto = await create("ownerA", { name: "Se vacia" });
      await seedMovement("a", dto.id, "debit", 800);
      await seedMovement("a", dto.id, "credit", 800);
      const off = await put("ownerA", `${CASH}/${dto.id}`, { isActive: false });
      expect(off.status).toBe(200);
      expect(apiSuccessSchema(CashAccountDtoSchema).parse(off.body).data).toMatchObject({
        isActive: false,
        balance: 0,
      });
      const on = await put("ownerA", `${CASH}/${dto.id}`, { isActive: true });
      expect(on.status).toBe(200);
      expect(apiSuccessSchema(CashAccountDtoSchema).parse(on.body).data!.isActive).toBe(true);
      expect((await audit(dto.id)).map((e) => e.action)).toHaveLength(3);
    });

    it("409 CONFLICT al reactivar si otra caja activa ya usa el nombre", async () => {
      const old = await create("ownerA", { name: "Repetida" });
      await put("ownerA", `${CASH}/${old.id}`, { isActive: false });
      await create("ownerA", { name: "Repetida" });
      const res = await put("ownerA", `${CASH}/${old.id}`, { isActive: true });
      expect(res.status).toBe(409);
      expect(ApiErrorResponseSchema.parse(res.body).code).toBe("CONFLICT");
      const [row] = await rows<{ isActive: boolean }>(
        `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
        [old.id],
      );
      expect(row!.isActive).toBe(false);
    });

    it("renombrar una caja inactiva a un nombre que usa una activa si se puede (sigue inactiva)", async () => {
      const old = await create("ownerA", { name: "Inactiva" });
      await put("ownerA", `${CASH}/${old.id}`, { isActive: false });
      await create("ownerA", { name: "Activa" });
      expect((await put("ownerA", `${CASH}/${old.id}`, { name: "Activa" })).status).toBe(200);
    });

    it("no cambia clase, custodia ni moneda aunque vengan en el cuerpo", async () => {
      const dto = await create("ownerA", { kind: "cash", custody: "own", currency: "ARS" });
      const res = await put("ownerA", `${CASH}/${dto.id}`, {
        name: "Otro",
        kind: "bank",
        custody: "third_party",
        currency: "USD",
      });
      expect([200, 422]).toContain(res.status);
      const [row] = await rows<{ kind: string; custody: string; currency: string }>(
        `SELECT "kind","custody","currency" FROM "CashAccount" WHERE "id" = $1`,
        [dto.id],
      );
      expect(row).toEqual({ kind: "cash", custody: "own", currency: "ARS" });
    });

    it("422 sin nombre ni estado", async () => {
      const dto = await create("ownerA");
      expect((await put("ownerA", `${CASH}/${dto.id}`, {})).status).toBe(422);
    });

    it("la caja de otro tenant es 404 y no cambia (SEC-29 parcial)", async () => {
      const foreign = await create("ownerB", { name: "De B" });
      const world = await snapshotTenant(h.migrator, h.seed.b.id);
      for (const change of [{ name: "Robada" }, { isActive: false }]) {
        const res = await put("ownerA", `${CASH}/${foreign.id}`, change);
        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain("De B");
      }
      expect(diffSnapshots(world, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      expect((await put("ownerA", `${CASH}/${randomUUID()}`, { name: "x" })).status).toBe(404);
    });

    it("403 para el agente", async () => {
      const dto = await create("ownerA");
      expect((await put("agentA", `${CASH}/${dto.id}`, { name: "Nuevo" })).status).toBe(403);
    });
  });

  describe("GET /cash-accounts/:id/movements", () => {
    it("pagina de forma estable, mas nuevos primero por defecto, y valida el contrato", async () => {
      const dto = await create("ownerA");
      const days = ["2026-11-01", "2026-11-02", "2026-11-02", "2026-11-03", "2026-11-04"];
      for (const [i, day] of days.entries()) await seedMovement("a", dto.id, "debit", 100 + i, day);

      const page = async (n: number, extra = "") => {
        const res = await get("ownerA", `${CASH}/${dto.id}/movements?page=${n}&pageSize=2${extra}`);
        expect(res.status).toBe(200);
        return apiSuccessSchema(CashMovementListDtoSchema).parse(res.body).data!;
      };
      const [p1, p2, p3] = [await page(1), await page(2), await page(3)];
      expect(p1).toMatchObject({ total: 5, totalPages: 3, page: 1, pageSize: 2 });
      expect(p1.items).toHaveLength(2);
      expect(p3.items).toHaveLength(1);
      const all = [...p1.items, ...p2.items, ...p3.items];
      expect(new Set(all.map((l) => `${l.transactionId}:${l.lineNo}`)).size).toBe(5);
      expect(all.map((l) => l.occurredOn)).toEqual([...days].reverse());
      expect(all.every((l) => l.direction === "debit" && l.currency === "ARS")).toBe(true);
      // Repetir la misma pagina da lo mismo (orden total determinista).
      expect((await page(2)).items).toEqual(p2.items);

      const asc = await page(1, "&order=asc");
      expect(asc.items.map((l) => l.occurredOn)).toEqual(["2026-11-01", "2026-11-02"]);
    });

    it("filtra por from y to (inclusivos) y rechaza un rango invertido", async () => {
      const dto = await create("ownerA");
      for (const day of ["2026-10-30", "2026-11-05", "2026-11-06", "2026-11-20"]) {
        await seedMovement("a", dto.id, "debit", 10, day);
      }
      const res = await get(
        "ownerA",
        `${CASH}/${dto.id}/movements?from=2026-11-05&to=2026-11-06&order=asc`,
      );
      const data = apiSuccessSchema(CashMovementListDtoSchema).parse(res.body).data!;
      expect(data.items.map((l) => l.occurredOn)).toEqual(["2026-11-05", "2026-11-06"]);
      expect(data.total).toBe(2);
      expect(
        (await get("ownerA", `${CASH}/${dto.id}/movements?from=2026-11-09&to=2026-11-01`)).status,
      ).toBe(422);
      expect((await get("ownerA", `${CASH}/${dto.id}/movements?page=0`)).status).toBe(422);
    });

    it("solo trae los movimientos de esa caja", async () => {
      const one = await create("ownerA", { name: "Una" });
      const two = await create("ownerA", { name: "Otra" });
      await seedMovement("a", one.id, "debit", 11);
      await seedMovement("a", two.id, "debit", 22);
      const res = await get("ownerA", `${CASH}/${one.id}/movements`);
      const data = apiSuccessSchema(CashMovementListDtoSchema).parse(res.body).data!;
      expect(data.items.map((l) => l.amount)).toEqual([11]);
    });

    it("una caja sin movimientos, o sembrada sin cuenta del libro, devuelve una pagina vacia", async () => {
      const dto = await create("ownerA");
      const empty = await get("ownerA", `${CASH}/${dto.id}/movements`);
      expect(apiSuccessSchema(CashMovementListDtoSchema).parse(empty.body).data).toMatchObject({
        items: [],
        total: 0,
      });

      const [raw] = await rows<{ id: string }>(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Sin cuenta','cash','own','ARS') RETURNING "id"`,
        [h.seed.a.id],
      );
      const res = await get("ownerA", `${CASH}/${raw!.id}/movements`);
      expect(res.status).toBe(200);
      expect(apiSuccessSchema(CashMovementListDtoSchema).parse(res.body).data).toMatchObject({
        items: [],
        total: 0,
      });
    });

    it("la caja de otro tenant es 404 y no filtra sus movimientos", async () => {
      const foreign = await create("ownerB", { name: "De B" });
      await seedMovement("b", foreign.id, "debit", 31337);
      const res = await get("ownerA", `${CASH}/${foreign.id}/movements`);
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain("31337");
      expect((await get("ownerA", `${CASH}/${randomUUID()}/movements`)).status).toBe(404);
    });

    it("403 para el agente y 401 sin sesion", async () => {
      const dto = await create("ownerA");
      expect((await get("agentA", `${CASH}/${dto.id}/movements`)).status).toBe(403);
      expect((await request(app).get(`${CASH}/${dto.id}/movements`)).status).toBe(401);
    });
  });
});
