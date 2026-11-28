import { randomUUID } from "node:crypto";
import {
  LeasePaymentDtoSchema,
  LeasePaymentListDtoSchema,
  roundHalfUp,
  splitByShares,
  type LeasePaymentDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { seedDraftContract } from "../../test-utils/management-fixtures.js";
import { enableManagement, type SeedContractOptions } from "./installments-fixtures.js";
import {
  balancesByCode,
  contractWithIssuedInstallments,
  ledgerRows,
  seedCashAccount,
  setAgentsCanCollect,
  type CollectionsContract,
  type ContractTerms,
  type SeedCashOptions,
} from "./management-collections-fixtures.js";

/**
 * Modulo `collections` (GM4-04, D47): `POST /payments` (L17), `GET /payments` y `GET /payments/:id`. Postgres real con RLS y dos
 * tenants (A y B). Cada rama de L17 asignada a esta tarea (01..22, 25 y 26), los casos de oro CO-03 (con CO-03b y CO-03c) y CO-05 por
 * la API con los asientos EXACTOS de `docs/gestion-casos-de-oro.md`, la idempotencia (secuencial y concurrente) y la carrera de dos
 * cobros sobre la misma cuota. La reversa (L22) y CO-06 estan en `management-collections-reversal.int.test.ts`.
 */

const PAYMENTS = "/api/v1/management/payments";
const BIG = (value: number | string): bigint => BigInt(value);

describe("gestion · cobros (GM4-04)", () => {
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
    // La siembra comun deja un contrato activo, una cuota y un cobro por tenant: se cierra el contrato (un contrato `ended` sigue
    // siendo cobrable) para que cada prueba parta solo con lo que siembra.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const key = (): string => `key-${randomUUID()}`;
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const pay = (as: As, body: object, idempotencyKey: string = key()) =>
    request(app).post(PAYMENTS).set(w.as(as)).set("Idempotency-Key", idempotencyKey).send(body);
  const reverse = (as: As, id: string, body: object = { reasonCode: "wrong_amount" }) =>
    request(app).post(`${PAYMENTS}/${id}/reverse`).set(w.as(as)).send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const countOf = async (table: string, where = "TRUE", params: unknown[] = []) =>
    Number(
      (
        await rows<{ n: string }>(
          `SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`,
          params,
        )
      )[0]!.n,
    );

  /** Cuenta de lo que un rechazo NO debe tocar: cobros, asientos, recibos y la secuencia de recibos. */
  const footprint = async () => ({
    payments: await countOf("LeasePayment"),
    allocations: await countOf("PaymentAllocation"),
    shares: await countOf("PaymentOwnerShare"),
    receipts: await countOf("Receipt"),
    transactions: await countOf("LedgerTransaction"),
    entries: await countOf("LedgerEntry"),
    receiptSequence: (
      await rows<{ v: number }>(
        `SELECT "lastValue" AS v FROM "ManagementSequence" WHERE "name" = 'receipt' ORDER BY "tenantId"`,
      )
    ).map((r) => r.v),
  });

  /** Contrato (un propietario salvo que se pida otro reparto) con sus cuotas emitidas por el job. */
  async function contract(
    over: Partial<Omit<SeedContractOptions, "tenant">> & {
      generatedAt?: string;
      terms?: ContractTerms;
      cash?: SeedCashOptions;
      tenant?: "a" | "b";
    } = {},
  ): Promise<CollectionsContract> {
    const { generatedAt, terms, cash, ...seed } = over;
    return contractWithIssuedInstallments(h, {
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt: generatedAt ?? "2026-08-02T15:00:00Z",
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600, ...terms },
      ...(cash ? { cash } : {}),
      ...seed,
    });
  }

  const bodyFor = (c: CollectionsContract, over: Record<string, unknown>) => ({
    contractId: c.contract.id,
    cashAccountId: c.cashId,
    method: "bank_transfer",
    ...over,
  });

  const parse = (res: { body: { data: unknown } }): LeasePaymentDto =>
    LeasePaymentDtoSchema.parse(res.body.data);

  const installmentRow = async (id: string) =>
    (
      await rows<{
        status: string;
        paidAmount: string;
        lateFeeUnpaid: string;
        interestFromDate: string;
      }>(
        `SELECT "status", "paidAmount"::text AS "paidAmount", "lateFeeUnpaid"::text AS "lateFeeUnpaid",
                to_char("interestFromDate", 'YYYY-MM-DD') AS "interestFromDate" FROM "Installment" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  const asRows = (r: { code: string; direction: string; amount: string }[]) =>
    r.map((x) => [x.code, x.direction, x.amount]);

  // =====================================================================================================================
  describe("feature, sesion y permisos (L17-01, L17-02)", () => {
    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en las cuatro rutas y no cambia nada", async () => {
      const c = await contract();
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const before = await footprint();
      for (const call of [
        pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-02" })),
        get("ownerA", PAYMENTS),
        get("ownerA", `${PAYMENTS}/${randomUUID()}`),
        reverse("ownerA", randomUUID()),
      ]) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(await footprint()).toEqual(before);
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      const id = randomUUID();
      for (const call of [
        request(app).post(PAYMENTS).send({}),
        request(app).get(PAYMENTS),
        request(app).get(`${PAYMENTS}/${id}`),
        request(app).post(`${PAYMENTS}/${id}/reverse`).send({}),
      ]) {
        await call.expect(401);
      }
    });

    it("L17-01: el agente sin `agentsCanCollect` recibe 403 FORBIDDEN y no se crea nada", async () => {
      const c = await contract();
      const before = await footprint();
      const created = await pay(
        "agentA",
        bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-02" }),
      ).expect(403);
      expect(created.body.code).toBe("FORBIDDEN");
      expect((await get("agentA", PAYMENTS).expect(403)).body.code).toBe("FORBIDDEN");
      expect((await get("agentA", `${PAYMENTS}/${randomUUID()}`).expect(403)).body.code).toBe(
        "FORBIDDEN",
      );
      expect(await footprint()).toEqual(before);
    });

    it("L17-02 y O-46: el agente con `agentsCanCollect` cobra y ve cobros, pero NO ve los honorarios (ownerShares vacio)", async () => {
      await setAgentsCanCollect(h, "a", true);
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const created = await pay(
        "agentA",
        bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" }),
      ).expect(201);
      const dto = parse(created);
      expect(dto.ownerShares).toEqual([]);
      expect(dto.allocations).toHaveLength(2);
      expect(await countOf("PaymentOwnerShare", `"paymentId" = $1`, [dto.id])).toBe(1);
      expect(parse(await get("agentA", `${PAYMENTS}/${dto.id}`).expect(200)).ownerShares).toEqual(
        [],
      );
      // El dueño, en cambio, ve el reparto con los honorarios.
      const asOwner = parse(await get("ownerA", `${PAYMENTS}/${dto.id}`).expect(200));
      expect(asOwner.ownerShares).toHaveLength(1);
      expect(asOwner.ownerShares[0]).toMatchObject({ feeAmount: 1_170_000 });
      const list = LeasePaymentListDtoSchema.parse(
        (await get("agentA", `${PAYMENTS}?contractId=${c.contract.id}`).expect(200)).body.data,
      );
      expect(list.items.map((i) => i.id)).toEqual([dto.id]);
      expect(JSON.stringify(list)).not.toContain("feeAmount");
    });

    it("admin y owner cobran siempre; el tenantId del cuerpo se ignora", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const res = await pay(
        "adminA",
        bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-20", tenantId: h.seed.b.id }),
      ).expect(201);
      expect(res.text).not.toContain(h.seed.b.id);
      expect(
        (
          await rows<{ tenantId: string }>(
            `SELECT "tenantId" FROM "LeasePayment" WHERE "id" = $1`,
            [parse(res).id],
          )
        )[0]!.tenantId,
      ).toBe(h.seed.a.id);
    });

    it("exige la cabecera Idempotency-Key (422) y valida el cuerpo (monto entero positivo, fecha, medio)", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const before = await footprint();
      const good = bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-20" });
      const noKey = await request(app).post(PAYMENTS).set(w.as("ownerA")).send(good).expect(422);
      expect(noKey.body.code).toBe("VALIDATION_ERROR");
      await pay("ownerA", good, "corta").expect(422);
      for (const bad of [
        { ...good, amount: 0 },
        { ...good, amount: 100.5 },
        { ...good, amount: -5 },
        { ...good, receivedOn: "20/08/2026" },
        { ...good, method: "bitcoin" },
        { ...good, contractId: "no-es-uuid" },
        { ...good, cashAccountId: undefined },
      ]) {
        await pay("ownerA", bad).expect(422);
      }
      expect(await footprint()).toEqual(before);
    });
  });

  // =====================================================================================================================
  describe("CO-03 · cobro parcial con punitorios a la inmobiliaria (L17-12, 13, 14, 16, 18, 23)", () => {
    it("dos cobros reproducen cada fila de cada asiento y los saldos finales al centavo", async () => {
      const c = await contract();
      const [installmentId] = c.installmentIds;
      const baseline = await balancesByCode(h, "a");
      const lineId = (
        await rows<{ id: string }>(
          `SELECT "id" FROM "InstallmentLine" WHERE "installmentId" = $1`,
          [installmentId],
        )
      )[0]!.id;

      // Cobro 1 · 2026-08-20 · 20.000.000 · transferencia al banco de terceros.
      h.clock.set("2026-08-20T15:00:00Z");
      const first = parse(
        await pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      expect(first).toMatchObject({
        status: "posted",
        amount: 20_000_000,
        principalAmount: 19_500_000,
        lateFeeAmount: 500_000,
        lateFeeDestination: "agency",
        currency: "ARS",
        receivedOn: "2026-08-20",
      });
      expect(
        first.allocations.map((a) => [
          a.kind,
          a.periodMonth,
          a.installmentLineId,
          a.lineKind,
          a.amount,
        ]),
      ).toEqual([
        ["late_fee", "2026-08-01", null, null, 500_000],
        ["line", "2026-08-01", lineId, "rent", 19_500_000],
      ]);
      expect(first.ownerShares).toHaveLength(1);
      expect(first.ownerShares[0]).toMatchObject({
        kind: "collection",
        grossAmount: 19_500_000,
        lateFeeAmount: 0,
        feeAmount: 1_170_000,
        netAmount: 18_330_000,
        settlementId: null,
        voidedAt: null,
      });
      expect(asRows(await ledgerRows(h, `lease_payment:${first.id}`))).toEqual([
        ["1.2", "debit", "20000000"],
        ["1.4", "debit", "500000"],
        ["4.4", "credit", "500000"],
        ["1.4", "credit", "20000000"],
        ["2.2", "debit", "19500000"],
        ["2.1", "credit", "18330000"],
        ["2.7", "credit", "1170000"],
      ]);
      expect(await installmentRow(installmentId!)).toEqual({
        status: "partial",
        paidAmount: "19500000",
        lateFeeUnpaid: "0",
        interestFromDate: "2026-08-20",
      });

      // Cobro 2 · 2026-08-30 · 30.805.000 · cancela la cuota.
      h.clock.set("2026-08-30T15:00:00Z");
      const second = parse(
        await pay("ownerA", bodyFor(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(
          201,
        ),
      );
      expect(second).toMatchObject({ principalAmount: 30_500_000, lateFeeAmount: 305_000 });
      expect(second.ownerShares[0]).toMatchObject({
        grossAmount: 30_500_000,
        feeAmount: 1_830_000,
        netAmount: 28_670_000,
      });
      expect(asRows(await ledgerRows(h, `lease_payment:${second.id}`))).toEqual([
        ["1.2", "debit", "30805000"],
        ["1.4", "debit", "305000"],
        ["4.4", "credit", "305000"],
        ["1.4", "credit", "30805000"],
        ["2.2", "debit", "30500000"],
        ["2.1", "credit", "28670000"],
        ["2.7", "credit", "1830000"],
      ]);
      expect(await installmentRow(installmentId!)).toMatchObject({
        status: "paid",
        paidAmount: "50000000",
        lateFeeUnpaid: "0",
        interestFromDate: "2026-08-30",
      });

      // Saldos de CO-03 antes del retiro de fondos propios (CO-03: 1.2 50.805.000, 1.4 y 2.2 en 0, 2.1 47.000.000, 2.7 3.000.000 y
      // 4.4 805.000). El tenant trae saldos de la siembra comun: lo del contrato se mide por sus sub-cuentas y el resto, por diferencia.
      const after = await balancesByCode(h, "a");
      const delta = (code: string): bigint => (after[code] ?? 0n) - (baseline[code] ?? 0n);
      expect(delta("1.2")).toBe(50_805_000n);
      expect(delta("2.7")).toBe(3_000_000n);
      expect(delta("4.4")).toBe(805_000n);
      const owner = c.contract.ownerIds[0];
      const accountBalance = async (code: string, column: "contractId" | "personId", id: string) =>
        (
          await rows<{ balance: string }>(
            `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b
               JOIN "LedgerAccount" a ON a."id" = b."accountId" WHERE a."code" = $1 AND a."${column}" = $2`,
            [code, id],
          )
        )[0]!.balance;
      expect(await accountBalance("1.4", "contractId", c.contract.id)).toBe("0");
      expect(await accountBalance("2.2", "personId", owner!)).toBe("0");
      expect(await accountBalance("2.1", "personId", owner!)).toBe("47000000");

      // L17-23: recibos correlativos sin saltos con su punto de numeracion.
      const receipts = await rows<{ number: number; pointOfSale: number; voidedAt: Date | null }>(
        `SELECT "number", "pointOfSale", "voidedAt" FROM "Receipt" WHERE "paymentId" = ANY($1) ORDER BY "number"`,
        [[first.id, second.id]],
      );
      expect(receipts[1]!.number).toBe(receipts[0]!.number + 1);
      expect(receipts.every((r) => r.voidedAt === null)).toBe(true);
      expect(first.receipt).toMatchObject({ isVoided: false, number: receipts[0]!.number });
      expect(first.receipt!.label).toMatch(/^R 0001-\d{8}$/);
    });

    it("CO-03b: un cobro menor que los punitorios paga punitorios y no toca el capital; el resto queda impago", async () => {
      const c = await contract();
      const [installmentId] = c.installmentIds;
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 300_000, receivedOn: "2026-08-20" })).expect(201),
      );
      expect(dto).toMatchObject({ principalAmount: 0, lateFeeAmount: 300_000 });
      expect(dto.allocations.map((a) => [a.kind, a.amount])).toEqual([["late_fee", 300_000]]);
      expect(dto.ownerShares).toEqual([]); // sin capital cobrado no hay parte ni honorarios
      expect(asRows(await ledgerRows(h, `lease_payment:${dto.id}`))).toEqual([
        ["1.2", "debit", "300000"],
        ["1.4", "debit", "300000"],
        ["4.4", "credit", "300000"],
        ["1.4", "credit", "300000"],
      ]);
      expect(await installmentRow(installmentId!)).toEqual({
        status: "issued",
        paidAmount: "0",
        lateFeeUnpaid: "200000",
        interestFromDate: "2026-08-20",
      });
    });

    it("CO-03c / L17-15: con el punitorio al propietario va dentro de su Haber 2.1 (18.830.000), sin 4.4 y sin honorarios sobre el", async () => {
      const c = await contract({ terms: { lateFeeDestination: "owner" } });
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      expect(dto.lateFeeDestination).toBe("owner");
      expect(dto.ownerShares[0]).toMatchObject({
        grossAmount: 19_500_000,
        lateFeeAmount: 500_000,
        feeAmount: 1_170_000,
        netAmount: 18_830_000,
      });
      expect(asRows(await ledgerRows(h, `lease_payment:${dto.id}`))).toEqual([
        ["1.2", "debit", "20000000"],
        ["1.4", "debit", "500000"],
        ["1.4", "credit", "20000000"],
        ["2.2", "debit", "19500000"],
        ["2.1", "credit", "18830000"],
        ["2.7", "credit", "1170000"],
      ]);
    });
  });

  // =====================================================================================================================
  describe("CO-05 · contrato en USD (L17-06, L17-11)", () => {
    it("una caja en pesos se rechaza (422 CURRENCY_MISMATCH) sin tocar nada; el cobro total en USD reproduce el asiento B", async () => {
      const usd = await contract({
        currency: "USD",
        baseRent: 80_000,
        startDate: "2026-06-01",
        endDate: "2028-05-31",
        first: "2026-06-01",
        dueDay: 5,
        generatedAt: "2026-06-02T15:00:00Z",
        terms: { lateFeeDailyBp: 0, adminFeeBp: 700 },
      });
      const arsCash = await seedCashAccount(h, "a", { currency: "ARS" });
      const baselineArs = await balancesByCode(h, "a", "ARS");
      h.clock.set("2026-06-04T15:00:00Z");
      const before = await footprint();
      const wrong = await pay("ownerA", {
        ...bodyFor(usd, { amount: 80_000, receivedOn: "2026-06-04" }),
        cashAccountId: arsCash,
      }).expect(422);
      expect(wrong.body.code).toBe("CURRENCY_MISMATCH");
      expect(await footprint()).toEqual(before);

      const dto = parse(
        await pay("ownerA", bodyFor(usd, { amount: 80_000, receivedOn: "2026-06-04" })).expect(201),
      );
      expect(dto).toMatchObject({ currency: "USD", principalAmount: 80_000, lateFeeAmount: 0 });
      expect(dto.ownerShares[0]).toMatchObject({ feeAmount: 5_600, netAmount: 74_400 });
      expect(asRows(await ledgerRows(h, `lease_payment:${dto.id}`))).toEqual([
        ["1.2", "debit", "80000"],
        ["1.4", "credit", "80000"],
        ["2.2", "debit", "80000"],
        ["2.1", "credit", "74400"],
        ["2.7", "credit", "5600"],
      ]);
      // Las cuentas en pesos no se mueven: nunca se mezclan monedas.
      expect(await balancesByCode(h, "a", "ARS")).toEqual(baselineArs);
    });
  });

  // =====================================================================================================================
  describe("contrato y caja (L17-05, L17-06, L17-07, L17-22, L17-25, L17-26)", () => {
    it("L17-05 y L17-26: contrato o caja de otro tenant, o un contrato en borrador, responden 404 identico a uno inexistente", async () => {
      const mine = await contract();
      const theirs = await contract({ tenant: "b" });
      const draft = await seedDraftContract(h.migrator, h.seed.a.id);
      h.clock.set("2026-08-20T15:00:00Z");
      const before = await footprint();
      const base = { amount: 1_000_000, receivedOn: "2026-08-20", method: "bank_transfer" };
      const unknown = await pay("ownerA", {
        ...base,
        contractId: randomUUID(),
        cashAccountId: mine.cashId,
      }).expect(404);
      for (const body of [
        { ...base, contractId: theirs.contract.id, cashAccountId: mine.cashId },
        { ...base, contractId: mine.contract.id, cashAccountId: theirs.cashId },
        { ...base, contractId: draft, cashAccountId: mine.cashId },
        { ...base, contractId: mine.contract.id, cashAccountId: randomUUID() },
      ]) {
        const res = await pay("ownerA", body).expect(404);
        expect(res.body).toEqual(unknown.body);
      }
      expect(await footprint()).toEqual(before);
    });

    it("L17-07, L17-22 y caja inactiva: custodia propia, efectivo en un banco y caja desactivada se rechazan sin tocar nada", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const own = await seedCashAccount(h, "a", { custody: "own" });
      const inactive = await seedCashAccount(h, "a", { isActive: false });
      const before = await footprint();
      const base = { amount: 1_000_000, receivedOn: "2026-08-20" };
      expect(
        (await pay("ownerA", bodyFor(c, { ...base, cashAccountId: own })).expect(422)).body.code,
      ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
      const cashOnBank = await pay("ownerA", bodyFor(c, { ...base, method: "cash" })).expect(422);
      expect(cashOnBank.body.code).toBe("VALIDATION_ERROR");
      expect(cashOnBank.body.errors).toEqual([expect.objectContaining({ field: "method" })]);
      expect(
        (await pay("ownerA", bodyFor(c, { ...base, cashAccountId: inactive })).expect(422)).body
          .code,
      ).toBe("ACCOUNT_INACTIVE");
      expect(await footprint()).toEqual(before);
    });

    it("L17-22: un cobro en efectivo con una caja de efectivo de terceros asienta en 1.1", async () => {
      const c = await contract({ cash: { kind: "cash", name: "Caja chica" } });
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(
        await pay(
          "ownerA",
          bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-20", method: "cash" }),
        ).expect(201),
      );
      expect(asRows(await ledgerRows(h, `lease_payment:${dto.id}`))[0]).toEqual([
        "1.1",
        "debit",
        "1000000",
      ]);
    });

    it("L17-25: un contrato terminado o finalizado con deuda se puede cobrar", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      for (const status of ["terminated", "ended"] as const) {
        await h.migrator.query(
          `UPDATE "LeaseContract" SET "status" = $2, "terminatedOn" = CASE WHEN $2 = 'terminated' THEN '2026-08-15'::date END,
                 "terminationReason" = CASE WHEN $2 = 'terminated' THEN 'other' END WHERE "id" = $1`,
          [c.contract.id, status],
        );
        await pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        );
      }
    });
  });

  // =====================================================================================================================
  describe("fecha, deuda y monto (L17-08, L17-09, L17-10, L17-11, L17-12, L17-17)", () => {
    it("L17-08: fecha futura, a mas de 62 dias (salvo owner, con AuditLog) o anterior al ultimo cobro de la cuota", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-11-11T15:00:00Z"); // 93 dias despues del 2026-08-10
      const before = await footprint();
      const future = await pay(
        "ownerA",
        bodyFor(c, { amount: 1_000_000, receivedOn: "2026-11-12" }),
      ).expect(422);
      expect(future.body.code).toBe("BACKDATE_NOT_ALLOWED");
      const old = bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-12" });
      expect((await pay("adminA", old).expect(422)).body.code).toBe("BACKDATE_NOT_ALLOWED");
      expect(await footprint()).toEqual(before);

      const ok = parse(await pay("ownerA", old).expect(201));
      const audit = await rows<{ action: string; after: Record<string, unknown> }>(
        `SELECT "action", "after" FROM "AuditLog" WHERE "action" = 'management.ledger.backdated'`,
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.after).toMatchObject({ occurredOn: "2026-08-12" });
      expect(ok.receivedOn).toBe("2026-08-12");

      // Anterior al ultimo cobro de la cuota (2026-08-12): rechazado aunque este dentro de los 62 dias.
      h.clock.set("2026-08-30T15:00:00Z");
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'active' WHERE "id" = $1`, [
        c.contract.id,
      ]);
      const earlier = await pay(
        "ownerA",
        bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-11" }),
      ).expect(422);
      expect(earlier.body.code).toBe("BACKDATE_NOT_ALLOWED");
    });

    it("L17-09 y L17-10: contrato sin deuda (409 NOTHING_TO_ALLOCATE) y monto mayor que la deuda (422 PAYMENT_EXCEEDS_DEBT)", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      const before = await footprint();
      const exceeds = await pay(
        "ownerA",
        bodyFor(c, { amount: 50_000_001, receivedOn: "2026-08-05" }),
      ).expect(422);
      expect(exceeds.body.code).toBe("PAYMENT_EXCEEDS_DEBT");
      expect(await footprint()).toEqual(before);

      await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-08-05" })).expect(201);
      const none = await pay("ownerA", bodyFor(c, { amount: 1, receivedOn: "2026-08-05" })).expect(
        409,
      );
      expect(none.body.code).toBe("NOTHING_TO_ALLOCATE");
      // Un cobro rechazado no consume numero de recibo (L17-23): el proximo sigue al ultimo.
      const lastNumber = (
        await rows<{ n: number }>(
          `SELECT max("number") AS n FROM "Receipt" WHERE "tenantId" = $1`,
          [h.seed.a.id],
        )
      )[0]!.n;
      const seqValue = (
        await rows<{ v: number }>(
          `SELECT "lastValue" AS v FROM "ManagementSequence" WHERE "name" = 'receipt' AND "tenantId" = $1`,
          [h.seed.a.id],
        )
      )[0]!.v;
      expect(seqValue).toBe(lastNumber);
    });

    it("L17-11: cobro total en termino: cuota paid, sin punitorios, honorarios en 2.7", async () => {
      const c = await contract();
      h.clock.set("2026-08-05T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-08-05" })).expect(
          201,
        ),
      );
      expect(dto).toMatchObject({ lateFeeAmount: 0, principalAmount: 50_000_000 });
      expect(dto.ownerShares[0]).toMatchObject({ feeAmount: 3_000_000, netAmount: 47_000_000 });
      expect((await installmentRow(c.installmentIds[0]!)).status).toBe("paid");
    });

    it("L17-12: cobro parcial en termino imputa a las lineas por posicion (alquiler, luego expensas)", async () => {
      const c = await contract({
        baseRent: 1_000_000,
        terms: { lateFeeDailyBp: 0 },
        templates: [
          { kind: "expenses", description: "Expensas", amount: 200_000, fromPeriod: "2026-08-01" },
          { kind: "charge", description: "Seguro", amount: 50_000, fromPeriod: "2026-08-01" },
        ],
      });
      h.clock.set("2026-08-05T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 1_100_000, receivedOn: "2026-08-05" })).expect(
          201,
        ),
      );
      expect(dto.allocations.map((a) => [a.lineKind, a.amount])).toEqual([
        ["rent", 1_000_000],
        ["expenses", 100_000],
      ]);
      expect(await installmentRow(c.installmentIds[0]!)).toMatchObject({
        status: "partial",
        paidAmount: "1100000",
      });
    });

    it("L17-17: un cobro que cubre varias cuotas imputa de la mas vieja a la mas nueva, una imputacion por cuota y linea", async () => {
      const c = await contract({
        baseRent: 5_000_000,
        startDate: "2026-09-01",
        first: "2026-09-01",
        generatedAt: "2026-11-02T15:00:00Z", // sep, oct y nov emitidas
        terms: { lateFeeDailyBp: 0 },
      });
      expect(c.installmentIds).toHaveLength(3);
      h.clock.set("2026-11-05T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 12_000_000, receivedOn: "2026-11-05" })).expect(
          201,
        ),
      );
      expect(dto.allocations.map((a) => [a.periodMonth, a.kind, a.amount])).toEqual([
        ["2026-09-01", "line", 5_000_000],
        ["2026-10-01", "line", 5_000_000],
        ["2026-11-01", "line", 2_000_000],
      ]);
      const states = await Promise.all(c.installmentIds.map((id) => installmentRow(id)));
      expect(states.map((s) => s.status)).toEqual(["paid", "paid", "partial"]);
      // El punitorio de mora en cada cuota vencida se imputa primero (con tasa): se prueba en CO-03.
    });
  });

  // =====================================================================================================================
  describe("varios propietarios y honorarios (L17-19, L17-20, D48 O-43 y O-44)", () => {
    const owners = [7_000, 3_000];

    it("L17-19 y L17-20: reparto con splitByShares y honorarios por propietario acumulados; base `rent` cuenta solo el alquiler", async () => {
      const c = await contract({
        baseRent: 1_000_001,
        shares: owners,
        terms: { lateFeeDailyBp: 0, adminFeeBp: 600, adminFeeBase: "rent" },
        templates: [
          { kind: "expenses", description: "Expensas", amount: 100_000, fromPeriod: "2026-08-01" },
        ],
      });
      h.clock.set("2026-08-05T15:00:00Z");
      const shares = owners.map((shareBp, i) => ({ id: c.contract.ownerIds[i]!, shareBp }));
      const rent = splitByShares(1_000_001n, shares);
      const exp = splitByShares(100_000n, shares);

      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 1_100_001, receivedOn: "2026-08-05" })).expect(
          201,
        ),
      );
      expect(dto.ownerShares).toHaveLength(2);
      for (const share of rent) {
        const expenses = exp.find((e) => e.id === share.id)!.amount;
        const row = dto.ownerShares.find((s) => s.owner.id === share.id)!;
        const fee = roundHalfUp(share.amount * 600n, 10_000n);
        expect(BIG(row.grossAmount)).toBe(share.amount + expenses);
        expect(BIG(row.feeAmount)).toBe(fee); // los gastos no son base de honorarios
        expect(BIG(row.netAmount)).toBe(share.amount + expenses - fee);
      }
      // La suma de las partes es lo cobrado menos los honorarios y el libro balancea (2.7 = suma de los honorarios).
      const totalNet = dto.ownerShares.reduce((sum, s) => sum + s.netAmount, 0);
      const totalFee = dto.ownerShares.reduce((sum, s) => sum + s.feeAmount, 0);
      expect(totalNet + totalFee).toBe(1_100_001);
      const posting = await ledgerRows(h, `lease_payment:${dto.id}`);
      expect(posting.filter((r) => r.code === "2.7").map((r) => BIG(r.amount))).toEqual([
        BigInt(totalFee),
      ]);
      expect(posting.filter((r) => r.code === "2.2" && r.direction === "debit")).toHaveLength(2);
    });

    it("L17-20: con base `owner_collected` los gastos cobrados tambien son base", async () => {
      const c = await contract({
        baseRent: 1_000_000,
        shares: [10_000],
        terms: { lateFeeDailyBp: 0, adminFeeBp: 1_000, adminFeeBase: "owner_collected" },
        templates: [
          { kind: "expenses", description: "Expensas", amount: 200_000, fromPeriod: "2026-08-01" },
        ],
      });
      h.clock.set("2026-08-05T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 1_200_000, receivedOn: "2026-08-05" })).expect(
          201,
        ),
      );
      expect(dto.ownerShares[0]).toMatchObject({ grossAmount: 1_200_000, feeAmount: 120_000 });
    });

    it("O-43: el cobro que cancela una cuota con descuento y dos propietarios cierra el 2.2 de cada uno en cero", async () => {
      const c = await contract({
        baseRent: 1_000_005,
        shares: [6_667, 3_333],
        terms: { lateFeeDailyBp: 0, adminFeeBp: 0 },
        templates: [
          { kind: "expenses", description: "Expensas", amount: 100_000, fromPeriod: "2026-08-01" },
          {
            kind: "discount",
            description: "Bonificacion",
            amount: 100_003,
            fromPeriod: "2026-08-01",
          },
        ],
      });
      h.clock.set("2026-08-05T15:00:00Z");
      const parts = [123_457, 300_001, 576_544]; // suman el total de la cuota: 1.000.002
      const created: LeasePaymentDto[] = [];
      for (const amount of parts) {
        created.push(
          parse(await pay("ownerA", bodyFor(c, { amount, receivedOn: "2026-08-05" })).expect(201)),
        );
      }
      expect((await installmentRow(c.installmentIds[0]!)).status).toBe("paid");
      const byOwner = await rows<{ personId: string; balance: string }>(
        `SELECT a."personId", sum(b."balance")::text AS balance
           FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE a."code" = '2.2' AND a."personId" = ANY($1) GROUP BY a."personId"`,
        [c.contract.ownerIds],
      );
      expect(byOwner).toHaveLength(2);
      expect(byOwner.map((r) => r.balance)).toEqual(["0", "0"]); // sin residuos de 1 o 2 centavos
      // Y lo acreditado a los propietarios (2.1) mas lo retenido es todo lo cobrado.
      const total = created.reduce(
        (sum, p) => sum + p.ownerShares.reduce((s, o) => s + o.netAmount + o.feeAmount, 0),
        0,
      );
      expect(total).toBe(1_000_002);
    });
  });

  // =====================================================================================================================
  describe("idempotencia (L17-03, L17-04, L17-21)", () => {
    it("L17-03: el reintento con la misma clave y el mismo cuerpo devuelve 200 con el mismo cobro; un solo asiento y un solo recibo", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const idem = key();
      const body = bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20", reference: "TR-1" });
      const first = await pay("ownerA", body, idem).expect(201);
      const before = await footprint();
      const retry = await pay("ownerA", body, idem).expect(200);
      expect(retry.body.data).toEqual(first.body.data);
      expect(await footprint()).toEqual(before);
      expect(await countOf("LeasePayment", `"idempotencyKey" = $1`, [idem])).toBe(1);
    });

    it("L17-04: la misma clave con otro cuerpo responde 409 IDEMPOTENCY_CONFLICT y no cambia nada", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const idem = key();
      await pay(
        "ownerA",
        bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" }),
        idem,
      ).expect(201);
      const before = await footprint();
      for (const other of [
        { amount: 20_000_001, receivedOn: "2026-08-20" },
        { amount: 20_000_000, receivedOn: "2026-08-19" },
        { amount: 20_000_000, receivedOn: "2026-08-20", reference: "otra" },
        { amount: 20_000_000, receivedOn: "2026-08-20", method: "check" },
      ]) {
        const res = await pay("ownerA", bodyFor(c, other), idem).expect(409);
        expect(res.body.code).toBe("IDEMPOTENCY_CONFLICT");
      }
      expect(await footprint()).toEqual(before);
    });

    it("la clave es por tenant: la misma clave en B es otro cobro y no ve el de A", async () => {
      const a = await contract();
      const b = await contract({ tenant: "b" });
      h.clock.set("2026-08-20T15:00:00Z");
      const idem = key();
      const first = parse(
        await pay(
          "ownerA",
          bodyFor(a, { amount: 1_000_000, receivedOn: "2026-08-20" }),
          idem,
        ).expect(201),
      );
      const other = parse(
        await pay(
          "ownerB",
          bodyFor(b, { amount: 1_000_000, receivedOn: "2026-08-20" }),
          idem,
        ).expect(201),
      );
      expect(other.id).not.toBe(first.id);
    });

    it("pedidos CONCURRENTES con la misma clave y el mismo cuerpo: un solo cobro, un solo asiento y un solo recibo", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const idem = key();
      const body = bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" });
      const before = await footprint();
      const results = await Promise.all(Array.from({ length: 5 }, () => pay("ownerA", body, idem)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(results.map((r) => parse(r).id)).size).toBe(1);
      const after = await footprint();
      expect(after.payments).toBe(before.payments + 1);
      expect(after.receipts).toBe(before.receipts + 1);
      expect(after.transactions).toBe(before.transactions + 1);
      expect(await countOf("LeasePayment", `"idempotencyKey" = $1`, [idem])).toBe(1);
    });

    it("pedidos concurrentes con la misma clave y DISTINTO cuerpo: gana uno y el otro es 409 IDEMPOTENCY_CONFLICT", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const idem = key();
      const results = await Promise.all([
        pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-20" }), idem),
        pay("ownerA", bodyFor(c, { amount: 2_000_000, receivedOn: "2026-08-20" }), idem),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await countOf("LeasePayment", `"idempotencyKey" = $1`, [idem])).toBe(1);
    });

    it("L17-21: dos cobros simultaneos sobre la misma cuota se serializan: el segundo ve los saldos ya actualizados", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      // Cada uno cobra 30.000.000 de una deuda de 50.000.000: los dos juntos la superan.
      const results = await Promise.all([
        pay("ownerA", bodyFor(c, { amount: 30_000_000, receivedOn: "2026-08-05" })),
        pay("ownerA", bodyFor(c, { amount: 30_000_000, receivedOn: "2026-08-05" })),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      const rejected = results.find((r) => r.status === 422)!;
      expect(rejected.body.code).toBe("PAYMENT_EXCEEDS_DEBT");
      expect(await installmentRow(c.installmentIds[0]!)).toMatchObject({
        status: "partial",
        paidAmount: "30000000",
      });
      expect(await countOf("LeasePayment", `"contractId" = $1`, [c.contract.id])).toBe(1);
    });

    it("dos cobros simultaneos que SUMAN la deuda la cancelan sin pasarse ni duplicar imputaciones", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      const results = await Promise.all([
        pay("ownerA", bodyFor(c, { amount: 30_000_000, receivedOn: "2026-08-05" })),
        pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-05" })),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(await installmentRow(c.installmentIds[0]!)).toMatchObject({
        status: "paid",
        paidAmount: "50000000",
      });
      const lines = await rows<{ paid: string }>(
        `SELECT COALESCE(sum(a."amount"), 0)::text AS paid FROM "PaymentAllocation" a
          WHERE a."installmentId" = $1 AND a."kind" = 'line'`,
        [c.installmentIds[0]],
      );
      expect(lines[0]!.paid).toBe("50000000");
    });

    /** Resuelve `true` si la promesa NO termino en `ms` (sigue esperando un bloqueo), `false` si termino antes. */
    const staysPending = async (promise: Promise<unknown>, ms = 800): Promise<boolean> =>
      Promise.race([
        promise.then(() => false),
        new Promise<boolean>((r) => setTimeout(r, ms, true)),
      ]);

    it("GM4-12b · el cobro espera a una baja de la caja en curso (FOR UPDATE) y despues la ve inactiva: 422 ACCOUNT_INACTIVE", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      // Un primer cobro crea la sub-cuenta de la caja en el libro: el segundo ya no pasa por el chequeo de `ensureAccount`.
      await pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-05" })).expect(201);
      const baja = await h.pg.connect("migrator");
      try {
        await baja.query("BEGIN");
        await baja.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR UPDATE`, [c.cashId]);
        await baja.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [c.cashId]);
        const paying = pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-05" }));
        expect(await staysPending(paying)).toBe(true);
        await baja.query("COMMIT");
        const res = await paying;
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("ACCOUNT_INACTIVE");
        expect(await countOf("LeasePayment", `"cashAccountId" = $1`, [c.cashId])).toBe(1);
      } finally {
        await baja.query("ROLLBACK").catch(() => undefined);
        await baja.end();
      }
    });

    it("GM4-12b · la baja de la caja espera a un cobro en curso (FOR SHARE) y lee el saldo DESPUES: 409 CONFLICT y la caja sigue activa", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      const first = parse(
        await pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-05" })).expect(
          201,
        ),
      );
      await reverse("ownerA", first.id).expect(200); // saldo cero y sub-cuenta creada
      const [cashLedgerRow] = await rows<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "cashAccountId" = $1`,
        [c.cashId],
      );
      const [counterRow] = await rows<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "cashAccountId" IS NULL AND "currency" = 'ARS' LIMIT 1`,
        [h.seed.a.id],
      );
      const cobro = await h.pg.connect("migrator");
      try {
        // Un cobro en curso: tiene la caja `FOR SHARE` y asienta 1.000.000 que todavia no se ve.
        await cobro.query("BEGIN");
        await cobro.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR SHARE`, [c.cashId]);
        const tx = (
          await cobro.query<{ id: string }>(
            `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,'lease_payment','2026-08-05','lease_payment',$2,$3) RETURNING "id"`,
            [h.seed.a.id, randomUUID(), `race:${randomUUID()}`],
          )
        ).rows[0]!.id;
        for (const [lineNo, account, direction] of [
          [1, cashLedgerRow!.id, "debit"],
          [2, counterRow!.id, "credit"],
        ] as const) {
          await cobro.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,$3,$4,$5,1000000,'ARS')`,
            [h.seed.a.id, tx, lineNo, account, direction],
          );
        }
        const deactivating = request(app)
          .put(`/api/v1/management/cash-accounts/${c.cashId}`)
          .set(w.as("ownerA"))
          .send({ isActive: false })
          .then((res) => res);
        expect(await staysPending(deactivating)).toBe(true);
        await cobro.query("COMMIT");
        const res = await deactivating;
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("CONFLICT");
        expect(
          (
            await rows<{ isActive: boolean }>(
              `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
              [c.cashId],
            )
          )[0]!.isActive,
        ).toBe(true);
      } finally {
        await cobro.query("ROLLBACK").catch(() => undefined);
        await cobro.end();
      }
    });

    it("GM4-12b · desactivar la caja y cobrar a la vez (repetido): nunca queda una caja inactiva con saldo; uno de los dos falla con su error de dominio", async () => {
      const outcomes = { paid: 0, rejected: 0 };
      for (let round = 0; round < 8; round += 1) {
        const c = await contract({ terms: { lateFeeDailyBp: 0 } });
        h.clock.set("2026-08-05T15:00:00Z");
        const [payment, deactivation] = await Promise.all([
          pay("ownerA", bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-05" })),
          request(app)
            .put(`/api/v1/management/cash-accounts/${c.cashId}`)
            .set(w.as("ownerA"))
            .send({ isActive: false }),
        ]);
        if (payment.status === 201) {
          // El cobro gano: la caja tiene saldo, asi que la baja es 409 CONFLICT y la caja sigue activa.
          expect(deactivation.status).toBe(409);
          expect(deactivation.body.code).toBe("CONFLICT");
          outcomes.paid += 1;
        } else {
          // La baja gano (caja en cero): el cobro contra una caja inactiva es 422 ACCOUNT_INACTIVE y no deja nada.
          expect(deactivation.status).toBe(200);
          expect(payment.status).toBe(422);
          expect(payment.body.code).toBe("ACCOUNT_INACTIVE");
          expect(await countOf("LeasePayment", `"cashAccountId" = $1`, [c.cashId])).toBe(0);
          outcomes.rejected += 1;
        }
        const [state] = await rows<{ isActive: boolean; balance: string }>(
          `SELECT ca."isActive",
                  COALESCE(sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS balance
             FROM "CashAccount" ca
             LEFT JOIN "LedgerAccount" la ON la."cashAccountId" = ca."id"
             LEFT JOIN "LedgerEntry" e ON e."accountId" = la."id"
            WHERE ca."id" = $1 GROUP BY ca."id"`,
          [c.cashId],
        );
        expect(state!.isActive && true).toBe(payment.status === 201);
        if (!state!.isActive) expect(state!.balance).toBe("0");
      }
      expect(outcomes.paid + outcomes.rejected).toBe(8);
    });

    it("cobros simultaneos de contratos distintos que comparten caja, propietario y cuentas nuevas: sin interbloqueo y recibos correlativos", async () => {
      const shared = await contract({ terms: { lateFeeDailyBp: 0 } });
      const others: CollectionsContract[] = [];
      for (let index = 0; index < 3; index += 1) {
        others.push(await contract({ terms: { lateFeeDailyBp: 0 } }));
      }
      h.clock.set("2026-08-05T15:00:00Z");
      const before = await footprint();
      const results = await Promise.all(
        [shared, ...others].map((c) =>
          pay("ownerA", {
            ...bodyFor(c, { amount: 1_000_000, receivedOn: "2026-08-05" }),
            cashAccountId: shared.cashId,
          }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      const numbers = (
        await rows<{ number: number }>(
          `SELECT "number" FROM "Receipt" WHERE "tenantId" = $1 ORDER BY "number"`,
          [h.seed.a.id],
        )
      ).map((r) => r.number);
      expect(numbers).toEqual(numbers.map((_, i) => i + 1)); // sin saltos ni repetidos
      expect((await footprint()).receipts).toBe(before.receipts + 4);
    });
  });

  // =====================================================================================================================
  describe("lectura (GET) y aislamiento (L17-26, SEC-01)", () => {
    it("la lista filtra por contrato, estado y fechas, pagina, y valida el rango; el detalle cumple el contrato de packages/shared", async () => {
      const c = await contract({ terms: { lateFeeDailyBp: 0 } });
      h.clock.set("2026-08-05T15:00:00Z");
      const ids: string[] = [];
      for (const [day, amount] of [
        ["2026-08-03", 1_000_000],
        ["2026-08-04", 2_000_000],
        ["2026-08-05", 3_000_000],
      ] as const) {
        ids.push(
          parse(await pay("ownerA", bodyFor(c, { amount, receivedOn: day })).expect(201)).id,
        );
      }
      const list = async (qs: string) =>
        LeasePaymentListDtoSchema.parse(
          (await get("ownerA", `${PAYMENTS}?${qs}`).expect(200)).body.data,
        );
      const all = await list(`contractId=${c.contract.id}`);
      expect(all.items.map((i) => i.id)).toEqual([...ids].reverse()); // mas reciente primero
      expect(all.items[0]).toMatchObject({
        contractNumber: c.contract.number,
        status: "posted",
        cashAccountId: c.cashId,
      });
      expect(
        (await list(`contractId=${c.contract.id}&from=2026-08-04&to=2026-08-04`)).items,
      ).toHaveLength(1);
      expect((await list(`contractId=${c.contract.id}&status=reversed`)).total).toBe(0);
      const paged = await list(`contractId=${c.contract.id}&page=2&pageSize=2`);
      expect(paged).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
      expect(paged.items).toHaveLength(1);
      await get("ownerA", `${PAYMENTS}?from=2026-08-05&to=2026-08-01`).expect(422);
      const detail = await get("ownerA", `${PAYMENTS}/${ids[0]}`).expect(200);
      expect(parse(detail).id).toBe(ids[0]);
      expect(detail.text).not.toContain("tenantId");
      expect(detail.text).not.toContain("idempotencyKey");
      expect(detail.text).not.toContain("requestHash");
    });

    it("L17-26: el cobro de B es 404 identico a uno inexistente (lectura y reversa) y B no cambia", async () => {
      const a = await contract();
      const b = await contract({ tenant: "b" });
      h.clock.set("2026-08-20T15:00:00Z");
      const foreign = parse(
        await pay("ownerB", bodyFor(b, { amount: 1_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      await pay("ownerA", bodyFor(a, { amount: 1_000_000, receivedOn: "2026-08-20" })).expect(201);
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const unknown = await get("ownerA", `${PAYMENTS}/${randomUUID()}`).expect(404);
      expect((await get("ownerA", `${PAYMENTS}/${foreign.id}`).expect(404)).body).toEqual(
        unknown.body,
      );
      expect((await reverse("ownerA", foreign.id).expect(404)).body).toEqual(unknown.body);
      const list = LeasePaymentListDtoSchema.parse(
        (await get("ownerA", PAYMENTS).expect(200)).body.data,
      );
      expect(list.items.map((i) => i.id)).not.toContain(foreign.id);
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      expect(parse(await get("ownerB", `${PAYMENTS}/${foreign.id}`).expect(200)).status).toBe(
        "posted",
      );
    });

    it("el cobro no deja datos personales en AuditLog ni genera trabajos de outbox", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      const outboxBefore = await countOf("OutboxJob");
      const dto = parse(
        await pay(
          "ownerA",
          bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20", reference: "TRF 998877" }),
        ).expect(201),
      );
      const audit = await rows<{
        userId: string;
        entity: string;
        before: unknown;
        after: Record<string, unknown>;
      }>(
        `SELECT "userId", "entity", "before", "after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.payment.created'`,
        [dto.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ entity: "LeasePayment", before: null });
      expect(audit[0]!.after).toMatchObject({
        contractId: c.contract.id,
        amount: 20_000_000,
        lateFeeAmount: 500_000,
      });
      const text = JSON.stringify(audit);
      expect(text).not.toContain("TRF 998877");
      expect(text).not.toContain("reference");
      expect(await countOf("OutboxJob")).toBe(outboxBefore);
    });
  });
});
