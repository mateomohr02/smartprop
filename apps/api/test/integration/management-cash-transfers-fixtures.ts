import { randomUUID } from "node:crypto";
import {
  CashTransferDtoSchema,
  CoverageDtoSchema,
  apiSuccessSchema,
  type CashTransferDto,
  type CoverageCurrencyDto,
} from "@smartprop/shared";
import request from "supertest";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import type { InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import {
  contractWithIssuedInstallments,
  type CollectionsContract,
  type ContractTerms,
} from "./management-collections-fixtures.js";

/**
 * Siembra y atajos de las pruebas de traspasos y cobertura (GM5-05). Todo por la API salvo las cajas y los contratos, que se siembran
 * como `migrator` (dueño con BYPASSRLS): es solo siembra; las aserciones usan la API o el rol `app`.
 */

export const MGMT = "/api/v1/management";
export const TRANSFERS = `${MGMT}/cash/transfers`;
export const COVERAGE = `${MGMT}/cash/coverage`;
export const PAYMENTS = `${MGMT}/payments`;

export type As = "ownerA" | "adminA" | "agentA" | "ownerB";

/** Lo que cada prueba arma en su `beforeEach`. */
export interface Kit {
  h: AuthHarness;
  w: InventoryWorld;
  app: ReturnType<AuthHarness["build"]>["app"];
}

export const newKey = (): string => `key-${randomUUID()}`;

export const getAs = (k: Kit, as: As, url: string) => request(k.app).get(url).set(k.w.as(as));

export const transfer = (k: Kit, as: As, body: object, idempotencyKey: string = newKey()) =>
  request(k.app).post(TRANSFERS).set(k.w.as(as)).set("Idempotency-Key", idempotencyKey).send(body);

export const reverseTransfer = (
  k: Kit,
  as: As,
  id: string,
  body: object = { reasonCode: "wrong_amount" },
) => request(k.app).post(`${TRANSFERS}/${id}/reverse`).set(k.w.as(as)).send(body);

export const pay = (k: Kit, as: As, body: object, idempotencyKey: string = newKey()) =>
  request(k.app).post(PAYMENTS).set(k.w.as(as)).set("Idempotency-Key", idempotencyKey).send(body);

export const reversePayment = (k: Kit, as: As, id: string, reasonCode = "wrong_amount") =>
  request(k.app).post(`${PAYMENTS}/${id}/reverse`).set(k.w.as(as)).send({ reasonCode });

export const parseTransfer = (res: { body: { data: unknown } }): CashTransferDto =>
  apiSuccessSchema(CashTransferDtoSchema).parse(res.body).data;

/** Cobertura de la moneda de la respuesta de `GET /cash/coverage`, validada contra el contrato. */
export async function coverageOf(
  k: Kit,
  currency: "ARS" | "USD" = "ARS",
  as: As = "ownerA",
): Promise<CoverageCurrencyDto> {
  const res = await getAs(k, as, COVERAGE).expect(200);
  const dto = apiSuccessSchema(CoverageDtoSchema).parse(res.body).data;
  const found = dto.currencies.find((c) => c.currency === currency);
  if (!found) throw new Error(`la cobertura no trae la moneda ${currency}`);
  return found;
}

export const rows = async <T = Record<string, unknown>>(
  h: AuthHarness,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> => (await h.migrator.query(sql, params)).rows as T[];

export const countOf = async (
  h: AuthHarness,
  table: string,
  where = "TRUE",
  params: unknown[] = [],
): Promise<number> =>
  Number(
    (
      await rows<{ n: string }>(
        h,
        `SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`,
        params,
      )
    )[0]!.n,
  );

/** Cuenta de lo que un rechazo NO debe tocar: traspasos, asientos y movimientos. */
export const transferFootprint = async (h: AuthHarness) => ({
  transfers: await countOf(h, "CashTransfer"),
  transactions: await countOf(h, "LedgerTransaction"),
  entries: await countOf(h, "LedgerEntry"),
  audit: await countOf(h, "AuditLog", `"entity" = 'CashTransfer'`),
});

/** Contrato del caso de oro CO-03 (6 % de honorarios, punitorios de 10 bp al dia para la inmobiliaria) con su cuota emitida. */
export async function co03Contract(
  h: AuthHarness,
  over: { terms?: ContractTerms; cash?: { kind?: "cash" | "bank" } } = {},
): Promise<CollectionsContract> {
  return contractWithIssuedInstallments(h, {
    startDate: "2026-08-01",
    endDate: "2028-07-31",
    baseRent: 50_000_000,
    first: "2026-08-01",
    generatedAt: "2026-08-02T15:00:00Z",
    terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600, ...over.terms },
    ...(over.cash ? { cash: over.cash } : {}),
  });
}

export const paymentBody = (c: CollectionsContract, over: Record<string, unknown>) => ({
  contractId: c.contract.id,
  cashAccountId: c.cashId,
  method: "bank_transfer",
  ...over,
});

/** Los dos cobros de CO-03 (20.000.000 el 2026-08-20 y 30.805.000 el 2026-08-30): deja el reloj en 2026-09-01. */
export async function payCo03(k: Kit, c: CollectionsContract): Promise<void> {
  k.h.clock.set("2026-08-20T15:00:00Z");
  await pay(k, "ownerA", paymentBody(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(
    201,
  );
  k.h.clock.set("2026-08-30T15:00:00Z");
  await pay(k, "ownerA", paymentBody(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(
    201,
  );
  k.h.clock.set("2026-09-01T15:00:00Z");
}

/** Cuerpo de un traspaso. */
export const transferBody = (
  from: string,
  to: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  kind: "between_accounts",
  fromCashAccountId: from,
  toCashAccountId: to,
  amount: 1_000_000,
  occurredOn: "2026-09-01",
  ...over,
});

/** Una respuesta de error reducida a lo que debe ser identico entre un recurso ajeno y uno inexistente. */
export const shapeOf = (res: request.Response): string =>
  JSON.stringify({
    status: res.status,
    message: (res.body as { message?: unknown }).message,
    code: (res.body as { code?: unknown }).code,
  });
