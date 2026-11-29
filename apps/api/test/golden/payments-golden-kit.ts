import { randomUUID } from "node:crypto";
import {
  CashAccountDtoSchema,
  LeasePaymentDtoSchema,
  LesseeStatementDtoSchema,
  OwnerStatementDtoSchema,
  ReceiptDtoSchema,
  type LeasePaymentDto,
  type LesseeStatementDto,
  type OwnerStatementDto,
  type ReceiptDto,
  type StatementLineDto,
} from "@smartprop/shared";
import request from "supertest";
import { expect } from "vitest";
import type { GoldenWorld } from "../../test-utils/golden-world.js";

/**
 * Ayudas de los casos de oro de GM4 (CO-03, CO-05 y CO-06): todo por la API real del panel (`ownerA`) y la lectura del libro como
 * `migrator`. NO calculan ningun importe: los importes de cada caso van escritos a mano, del documento `docs/gestion-casos-de-oro.md`.
 */
export const MGMT = "/api/v1/management";
export const PAYMENTS = `${MGMT}/payments`;

export interface CreatedLease {
  contractId: string;
  ownerPersonId: string;
  lesseeId: string;
  propertyId: string;
}

/** Alta y activacion de un contrato por la API (titular al 100 %); `activate` permite activar con el deposito recibido. */
export async function createLease(
  g: GoldenWorld,
  input: {
    ownerName: string;
    lesseeName: string;
    contract: Record<string, unknown>;
    activate?: Record<string, unknown>;
  },
): Promise<CreatedLease> {
  const person = async (name: string, role: string): Promise<string> => {
    const res = await g.iw.post("ownerA", `${MGMT}/people`, {
      kind: "natural",
      name,
      roles: [role],
    });
    expect(res.status, res.text).toBe(201);
    return res.body.data.id as string;
  };
  const ownerPersonId = await person(input.ownerName, "owner");
  const lesseeId = await person(input.lesseeName, "lessee");
  const propertyId = await g.iw.createProperty("ownerA");
  const owners = await g.iw.put("ownerA", `${MGMT}/properties/${propertyId}/owners`, {
    owners: [{ personId: ownerPersonId, shareBp: 10_000 }],
  });
  expect(owners.status, owners.text).toBe(200);
  const created = await g.iw.post("ownerA", `${MGMT}/contracts`, {
    propertyId,
    lesseeId,
    currency: "ARS",
    dueDay: 10,
    lateFeeDailyBp: 0,
    lateFeeDestination: "owner",
    adminFeeBase: "rent",
    ...input.contract,
  });
  expect(created.status, created.text).toBe(201);
  const contractId = created.body.data.id as string;
  const activated = await g.iw.post(
    "ownerA",
    `${MGMT}/contracts/${contractId}/activate`,
    input.activate ?? {},
  );
  expect(activated.status, activated.text).toBe(200);
  return { contractId, ownerPersonId, lesseeId, propertyId };
}

/** Caja o banco por la API (`POST /cash-accounts`). */
export async function createCash(
  g: GoldenWorld,
  over: {
    name: string;
    currency?: "ARS" | "USD";
    custody?: "third_party" | "own";
    kind?: "cash" | "bank";
  },
): Promise<string> {
  const res = await request(g.app)
    .post(`${MGMT}/cash-accounts`)
    .set(g.as("ownerA"))
    .send({ kind: "bank", custody: "third_party", currency: "ARS", ...over });
  expect(res.status, res.text).toBe(201);
  return CashAccountDtoSchema.parse(res.body.data).id;
}

export async function cashBalance(g: GoldenWorld, cashAccountId: string): Promise<number> {
  const res = await request(g.app).get(`${MGMT}/cash-accounts`).set(g.as("ownerA"));
  expect(res.status, res.text).toBe(200);
  const list = res.body.data as { id: string; balance: number }[];
  const found = list.find((c) => c.id === cashAccountId);
  expect(found, "la caja figura en la lista").toBeDefined();
  return found!.balance;
}

export const pay = (
  g: GoldenWorld,
  body: object,
  idempotencyKey: string = `key-${randomUUID()}`,
  as: "ownerA" | "adminA" | "agentA" | "ownerB" = "ownerA",
) => request(g.app).post(PAYMENTS).set(g.as(as)).set("Idempotency-Key", idempotencyKey).send(body);

export const reverse = (
  g: GoldenWorld,
  paymentId: string,
  body: object = { reasonCode: "wrong_amount" },
) => request(g.app).post(`${PAYMENTS}/${paymentId}/reverse`).set(g.as("ownerA")).send(body);

export const parsePayment = (res: { body: { data: unknown } }): LeasePaymentDto =>
  LeasePaymentDtoSchema.parse(res.body.data);

export async function getReceipt(g: GoldenWorld, paymentId: string): Promise<ReceiptDto> {
  const res = await request(g.app).get(`${PAYMENTS}/${paymentId}/receipt`).set(g.as("ownerA"));
  expect(res.status, res.text).toBe(200);
  return ReceiptDtoSchema.parse(res.body.data);
}

export async function lesseeStatement(
  g: GoldenWorld,
  contractId: string,
  query = "",
): Promise<LesseeStatementDto> {
  const res = await request(g.app)
    .get(`${MGMT}/ledger/statements/lessee/${contractId}${query}`)
    .set(g.as("ownerA"));
  expect(res.status, res.text).toBe(200);
  return LesseeStatementDtoSchema.parse(res.body.data);
}

export async function ownerStatement(
  g: GoldenWorld,
  personId: string,
  currency: "ARS" | "USD" = "ARS",
): Promise<OwnerStatementDto> {
  const res = await request(g.app)
    .get(`${MGMT}/ledger/statements/owner/${personId}?currency=${currency}`)
    .set(g.as("ownerA"));
  expect(res.status, res.text).toBe(200);
  return OwnerStatementDtoSchema.parse(res.body.data);
}

/** Las filas de una seccion de cuenta corriente como las lee una persona: etiqueta, lado, monto y saldo. */
export const statementRows = (lines: readonly StatementLineDto[]) =>
  lines.map((l) => [l.label, l.direction, l.amount, l.balanceAfter]);

/** Una fila de un asiento tal como la muestra el documento de oro: cuenta, lado, importe y de quien es la cuenta. */
export interface EntryRow {
  code: string;
  direction: string;
  amount: string;
  currency: string;
  personId: string | null;
  contractId: string | null;
  cashAccountId: string | null;
}

/** Los movimientos del asiento de una clave de idempotencia, en el orden del asiento (`lineNo`). */
export function entriesByKey(g: GoldenWorld, idempotencyKey: string): Promise<EntryRow[]> {
  return g.q<EntryRow>(
    `SELECT a."code", e."direction", e."amount"::text AS "amount", e."currency", a."personId", a."contractId", a."cashAccountId"
       FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
       JOIN "LedgerAccount" a ON a."id" = e."accountId"
      WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2 ORDER BY e."lineNo"`,
    [g.h.seed.a.id, idempotencyKey],
  );
}

/** Lado y neto de un asiento: Σ debitos y Σ creditos por moneda (el control del documento: deben ser iguales). */
export async function totalsByKey(
  g: GoldenWorld,
  idempotencyKey: string,
): Promise<Record<string, { debit: bigint; credit: bigint }>> {
  const rows = await g.q<{ currency: string; debit: string; credit: string }>(
    `SELECT e."currency",
            COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)::text AS debit,
            COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)::text AS credit
       FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
      WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2 GROUP BY e."currency"`,
    [g.h.seed.a.id, idempotencyKey],
  );
  return Object.fromEntries(
    rows.map((r) => [r.currency, { debit: BigInt(r.debit), credit: BigInt(r.credit) }]),
  );
}

/**
 * Saldo (en el sentido normal de la cuenta: la vista `LedgerBalance`) de un codigo de A en una moneda, sumando las sub-cuentas que
 * cumplan el filtro (persona, contrato o caja). Sin filtro suma todas las del tenant.
 */
export async function normalBalance(
  g: GoldenWorld,
  code: string,
  currency: "ARS" | "USD",
  scope: { personId?: string; contractId?: string; cashAccountId?: string } = {},
): Promise<bigint> {
  const rows = await g.q<{ balance: string }>(
    `SELECT COALESCE(sum(b."balance"), 0)::text AS balance
       FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
      WHERE b."tenantId" = $1 AND a."code" = $2 AND b."currency" = $3
        AND ($4::uuid IS NULL OR a."personId" = $4) AND ($5::uuid IS NULL OR a."contractId" = $5)
        AND ($6::uuid IS NULL OR a."cashAccountId" = $6)`,
    [
      g.h.seed.a.id,
      code,
      currency,
      scope.personId ?? null,
      scope.contractId ?? null,
      scope.cashAccountId ?? null,
    ],
  );
  return BigInt(rows[0]!.balance);
}

/** Todos los saldos del tenant por codigo y moneda (para medir lo que un caso agrega sobre lo que ya habia). */
export async function allBalances(g: GoldenWorld): Promise<Map<string, bigint>> {
  const rows = await g.q<{ key: string; balance: string }>(
    `SELECT a."code" || ':' || b."currency" AS key, sum(b."balance")::text AS balance
       FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
      WHERE b."tenantId" = $1 GROUP BY 1`,
    [g.h.seed.a.id],
  );
  return new Map(rows.map((r) => [r.key, BigInt(r.balance)]));
}

export const delta = (
  before: Map<string, bigint>,
  after: Map<string, bigint>,
  code: string,
  currency = "ARS",
): bigint => (after.get(`${code}:${currency}`) ?? 0n) - (before.get(`${code}:${currency}`) ?? 0n);

export interface InstallmentState {
  status: string;
  paidAmount: string;
  lateFeeUnpaid: string;
  interestFromDate: string;
  totalAmount: string;
  dueDate: string;
}

export async function installmentState(g: GoldenWorld, id: string): Promise<InstallmentState> {
  const rows = await g.q<InstallmentState>(
    `SELECT "status", "paidAmount"::text AS "paidAmount", "lateFeeUnpaid"::text AS "lateFeeUnpaid",
            to_char("interestFromDate", 'YYYY-MM-DD') AS "interestFromDate", "totalAmount"::text AS "totalAmount",
            to_char("dueDate", 'YYYY-MM-DD') AS "dueDate"
       FROM "Installment" WHERE "id" = $1`,
    [id],
  );
  return rows[0]!;
}

/** Cantidad de asientos del tenant A (para afirmar que un rechazo no escribio nada). */
export async function ledgerFootprint(g: GoldenWorld): Promise<{
  payments: number;
  receipts: number;
  transactions: number;
  entries: number;
}> {
  const count = async (table: string): Promise<number> =>
    Number(
      (
        await g.q<{ n: string }>(
          `SELECT count(*)::text AS n FROM "${table}" WHERE "tenantId" = $1`,
          [g.h.seed.a.id],
        )
      )[0]!.n,
    );
  return {
    payments: await count("LeasePayment"),
    receipts: await count("Receipt"),
    transactions: await count("LedgerTransaction"),
    entries: await count("LedgerEntry"),
  };
}

/** Control del documento: en cada asiento Σ debitos = Σ creditos por moneda (de todo el tenant A). */
export async function unbalancedTransactions(g: GoldenWorld): Promise<string[]> {
  const rows = await g.q<{ id: string }>(
    `SELECT t."id" FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
      WHERE t."tenantId" = $1 GROUP BY t."id", e."currency"
     HAVING sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END) <> 0`,
    [g.h.seed.a.id],
  );
  return rows.map((r) => r.id);
}

/**
 * Compara un asiento con la tabla del documento, fila por fila y EN ORDEN: `[cuenta, lado, importe]`, en la moneda indicada, y que
 * cada cuenta sea de quien corresponde (`1.4` del contrato, `2.1` y `2.2` del propietario, `1.1`/`1.2`/`1.3` de la caja, el resto sin
 * dueno). Los importes son centavos como texto (igualdad exacta).
 */
export function expectEntries(
  actual: readonly EntryRow[],
  expected: readonly (readonly [code: string, direction: "debit" | "credit", amount: number])[],
  scope: { contractId: string; ownerPersonId: string; cashAccountId: string; currency: string },
  label: string,
): void {
  expect(
    actual.map((r) => [r.code, r.direction, r.amount, r.currency]),
    `${label}: filas del asiento`,
  ).toEqual(
    expected.map(([code, direction, amount]) => [code, direction, String(amount), scope.currency]),
  );
  for (const row of actual) {
    const owner = ["2.1", "2.2"].includes(row.code) ? scope.ownerPersonId : null;
    const contract = ["1.4", "2.3"].includes(row.code) ? scope.contractId : null;
    const cash = ["1.1", "1.2", "1.3"].includes(row.code) ? scope.cashAccountId : null;
    expect(
      [row.personId, row.contractId, row.cashAccountId],
      `${label}: dueno de la cuenta ${row.code}`,
    ).toEqual([owner, contract, cash]);
  }
  const debit = expected.filter((e) => e[1] === "debit").reduce((s, e) => s + e[2], 0);
  const credit = expected.filter((e) => e[1] === "credit").reduce((s, e) => s + e[2], 0);
  expect(debit, `${label}: el documento cuadra (Debe = Haber)`).toBe(credit);
}
