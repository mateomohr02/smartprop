import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LeasePaymentDtoSchema, type LeasePaymentDto } from "@smartprop/shared";
import { extractPdfText } from "../../../../apps/api/test-utils/pdf-text.js";
import { expect } from "../../fixtures";
import { envelope, type Api, type ApiResult } from "../../support/api";
import type { TestDb } from "../../support/db";
import { featuresFile } from "../../support/features";
import type { ActiveLease, LedgerLine } from "./installments-adjustments";
import { MANAGEMENT_BASE } from "./index";
import {
  apiCreateLease,
  apiCreatePerson,
  apiCreateProperty,
  CONTRACTS_PATH,
  leaseBody,
  randomDni,
} from "./people-leases";

/**
 * Ayudas de E2E-14d (gestion v1, GM4-11): cobros, recibos con PDF, reversas, cajas y cuentas corrientes. Los contratos y los cobros
 * «de fondo» se dan de alta por la API real; lo que se prueba con navegador lo hace la prueba con la interfaz. Todo dato es ficticio.
 */

export const PAYMENTS_PATH = `${MANAGEMENT_BASE}/payments`;
export const RECEIPTS_PATH = `${MANAGEMENT_BASE}/receipts`;
export const CASH_ACCOUNTS_PATH = `${MANAGEMENT_BASE}/cash-accounts`;
export const STATEMENTS_PATH = `${MANAGEMENT_BASE}/ledger/statements`;
export const TRIAL_BALANCE = `${MANAGEMENT_BASE}/ledger/trial-balance`;

export const debtPath = (contractId: string, asOf?: string): string =>
  `${CONTRACTS_PATH}/${contractId}/debt${asOf ? `?asOf=${asOf}` : ""}`;

export const newKey = (): string => randomUUID();

// ---------------------------------------------------------------------------------------------------------------
// Formato (escrito a mano, NO con el codigo bajo prueba)
// ---------------------------------------------------------------------------------------------------------------

/** `fmt(19_500_000)` -> `$ 195.000,00`; `fmt(80_000, "USD")` -> `US$ 800,00`. Con espacio comun: Playwright normaliza el espacio duro. */
export function fmt(centavos: number, currency: "ARS" | "USD" = "ARS"): string {
  const negative = centavos < 0;
  const abs = Math.abs(centavos);
  const units = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const cents = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${currency === "USD" ? "US$" : "$"} ${units},${cents}`;
}

/** Lo que se escribe en el campo «Monto»: `19_500_000` -> `195000,00`. */
export function inputAmount(centavos: number): string {
  return `${String(Math.floor(centavos / 100))},${String(centavos % 100).padStart(2, "0")}`;
}

const MONTHS_LONG = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

/** `2026-10-01` -> `Octubre 2026` (como lo escribe el PDF). */
export function pdfPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${MONTHS_LONG[Number(month) - 1]!} ${year!}`;
}

/** `2026-10-01` -> `10/2026` (como lo escribe la cuenta corriente). */
export function statementPeriod(period: string): string {
  const [year, month] = period.split("-");
  return `${month!}/${year!}`;
}

/** Dias entre dos dias `AAAA-MM-DD` (calendario). */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string): number => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y!, m! - 1, d!);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** Punitorio de la regla de L17: `redondeo(saldo * dias * bp / 10.000)`, mitad arriba. Aritmetica entera (BigInt). */
export function lateFee(balance: number, days: number, dailyBp: number): number {
  const numerator = BigInt(balance) * BigInt(days) * BigInt(dailyBp);
  return Number((numerator * 2n + 10_000n) / 20_000n);
}

// ---------------------------------------------------------------------------------------------------------------
// Alta de datos por la API
// ---------------------------------------------------------------------------------------------------------------

export interface CashAccountApi {
  id: string;
  name: string;
  kind: "cash" | "bank";
  custody: "third_party" | "own";
  currency: "ARS" | "USD";
  balance: number;
  isActive: boolean;
}

export async function apiCreateCashAccount(
  api: Api,
  token: string,
  body: {
    name: string;
    kind: "cash" | "bank";
    custody: "third_party" | "own";
    currency: "ARS" | "USD";
  },
): Promise<CashAccountApi> {
  const result = await api.post(CASH_ACCOUNTS_PATH, { token, data: body });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return envelope(result).data as CashAccountApi;
}

export async function apiCashAccounts(api: Api, token: string): Promise<CashAccountApi[]> {
  const result = await api.get(CASH_ACCOUNTS_PATH, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return envelope(result).data as CashAccountApi[];
}

export interface LeaseWithOwnersSetup {
  token: string;
  owners: Array<{ personId: string; shareBp: number }>;
  address: string;
  lesseeName: string;
  terms: Record<string, unknown>;
  /** No activar: queda en borrador. */
  draft?: boolean;
  /** Primer periodo con cuota (por defecto, el mes de inicio). */
  firstInstallmentPeriod?: string;
}

/** Inquilino, inmueble con titulares, contrato y activacion (el contrato copia los propietarios del inmueble: L14-08). */
export async function createLeaseWithOwners(
  api: Api,
  setup: LeaseWithOwnersSetup,
): Promise<ActiveLease> {
  const lessee = await apiCreatePerson(api, setup.token, {
    kind: "natural",
    name: setup.lesseeName,
    roles: ["lessee"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  const propertyId = await apiCreateProperty(api, setup.token, setup.address, setup.owners);
  const created = await apiCreateLease(
    api,
    setup.token,
    leaseBody(propertyId, lessee.id, {
      indexType: "none",
      adjustEveryMonths: null,
      ...setup.terms,
    }),
  );
  if (setup.draft !== true) {
    const startDate = String(setup.terms.startDate);
    const activated = await api.post(`${CONTRACTS_PATH}/${created.id}/activate`, {
      token: setup.token,
      data: {
        firstInstallmentPeriod: setup.firstInstallmentPeriod ?? `${startDate.slice(0, 8)}01`,
      },
    });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
  }
  return {
    id: created.id,
    number: created.number,
    propertyId,
    lesseeId: lessee.id,
    address: setup.address,
  };
}

export interface PaymentBody {
  contractId: string;
  cashAccountId: string;
  amount: number;
  receivedOn: string;
  method?: "cash" | "bank_transfer" | "check" | "other";
  reference?: string;
}

export function postPayment(
  api: Api,
  token: string,
  body: PaymentBody,
  key: string | null = newKey(),
): Promise<ApiResult> {
  return api.post(PAYMENTS_PATH, {
    token,
    data: { method: "bank_transfer", ...body },
    ...(key !== null ? { headers: { "idempotency-key": key } } : {}),
  });
}

/** Cobro por la API que tiene que salir bien (201), validado contra el contrato de `@smartprop/shared`. */
export async function apiPay(
  api: Api,
  token: string,
  body: PaymentBody,
  key: string | null = newKey(),
): Promise<LeasePaymentDto> {
  const result = await postPayment(api, token, body, key);
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return LeasePaymentDtoSchema.parse(envelope(result).data);
}

export async function apiPayment(
  api: Api,
  token: string,
  paymentId: string,
): Promise<LeasePaymentDto> {
  const result = await api.get(`${PAYMENTS_PATH}/${paymentId}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return LeasePaymentDtoSchema.parse(envelope(result).data);
}

// ---------------------------------------------------------------------------------------------------------------
// Lecturas de datos (rol `migrator`, sin RLS)
// ---------------------------------------------------------------------------------------------------------------

export interface PaymentRow {
  id: string;
  contractId: string;
  cashAccountId: string;
  amount: number;
  principalAmount: number;
  lateFeeAmount: number;
  receivedOn: string;
  status: string;
  transactionId: string;
  reversalTransactionId: string | null;
  reversalReasonCode: string | null;
  reversalNote: string | null;
}

export async function paymentRows(db: TestDb, contractId: string): Promise<PaymentRow[]> {
  const rows = await db.rows<
    Omit<PaymentRow, "amount" | "principalAmount" | "lateFeeAmount"> & {
      amount: string;
      principalAmount: string;
      lateFeeAmount: string;
    }
  >(
    `SELECT "id", "contractId", "cashAccountId", "amount"::text AS amount, "principalAmount"::text AS "principalAmount",
            "lateFeeAmount"::text AS "lateFeeAmount", to_char("receivedOn",'YYYY-MM-DD') AS "receivedOn", "status",
            "transactionId", "reversalTransactionId", "reversalReasonCode", "reversalNote"
       FROM "LeasePayment" WHERE "contractId" = $1 ORDER BY "createdAt", "id"`,
    [contractId],
  );
  return rows.map((row) => ({
    ...row,
    amount: Number(row.amount),
    principalAmount: Number(row.principalAmount),
    lateFeeAmount: Number(row.lateFeeAmount),
  }));
}

export interface InstallmentCollection {
  id: string;
  periodMonth: string;
  dueDate: string;
  status: string;
  interestFromDate: string | null;
  lateFeeUnpaid: number;
  total: number;
}

export async function installmentCollections(
  db: TestDb,
  contractId: string,
): Promise<InstallmentCollection[]> {
  const rows = await db.rows<{
    id: string;
    periodMonth: string;
    dueDate: string;
    status: string;
    interestFromDate: string | null;
    lateFeeUnpaid: string;
    total: string;
  }>(
    `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS "periodMonth", to_char("dueDate",'YYYY-MM-DD') AS "dueDate", "status",
            to_char("interestFromDate",'YYYY-MM-DD') AS "interestFromDate", "lateFeeUnpaid"::text AS "lateFeeUnpaid",
            "totalAmount"::text AS total
       FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth", "createdAt"`,
    [contractId],
  );
  return rows.map((row) => ({
    ...row,
    lateFeeUnpaid: Number(row.lateFeeUnpaid),
    total: Number(row.total),
  }));
}

/** Orden estable para comparar los movimientos de un asiento sin depender de `lineNo`. */
export function sortedLines(lines: readonly LedgerLine[]): LedgerLine[] {
  return [...lines].sort((a, b) =>
    `${a.code}|${a.direction}|${String(a.amount).padStart(15, "0")}`.localeCompare(
      `${b.code}|${b.direction}|${String(b.amount).padStart(15, "0")}`,
    ),
  );
}

/**
 * Suma los movimientos de un asiento por cuenta, lado y titular (`codigo|lado|persona|contrato`): sirve cuando el libro parte una
 * partida en varias (por ejemplo, el neto y los punitorios de un propietario) y lo que importa es el total por cuenta.
 */
export function sumLines(lines: readonly LedgerLine[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) {
    const key = `${l.code}|${l.direction}|${l.personId ?? ""}|${l.contractId ?? ""}`;
    out[key] = (out[key] ?? 0) + l.amount;
  }
  return out;
}

/** Clave de `sumLines`. */
export const sumKey = (
  code: string,
  direction: "debit" | "credit",
  refs: { personId?: string; contractId?: string } = {},
): string => `${code}|${direction}|${refs.personId ?? ""}|${refs.contractId ?? ""}`;

export const line = (
  code: string,
  direction: "debit" | "credit",
  amount: number,
  refs: { personId?: string; contractId?: string } = {},
): LedgerLine => ({
  code,
  direction,
  amount,
  personId: refs.personId ?? null,
  contractId: refs.contractId ?? null,
});

/** Debe menos Haber de las cuentas con ese codigo en los asientos que nacen de los cobros de un contrato (incluye sus reversas). */
export async function netOfPayments(
  db: TestDb,
  tenantId: string,
  contractId: string,
  code: string,
): Promise<number> {
  const row = await db.one<{ net: string }>(
    `SELECT coalesce(sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS net
       FROM "LedgerEntry" e
       JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
       JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
      WHERE e."tenantId" = $1 AND a."code" = $2
        AND ((t."sourceType" = 'lease_payment' AND t."sourceId" IN (SELECT "id" FROM "LeasePayment" WHERE "contractId" = $3))
             OR (t."kind" = 'reversal' AND t."reversesTransactionId" IN (SELECT "transactionId" FROM "LeasePayment" WHERE "contractId" = $3)))`,
    [tenantId, code, contractId],
  );
  return Number(row.net);
}

/** Cantidad de asientos del libro que tocan el contrato (cuota, cobros y reversas). */
export async function contractTransactions(db: TestDb, contractId: string): Promise<string[]> {
  const rows = await db.rows<{ kind: string }>(
    `SELECT t."kind" FROM "LedgerTransaction" t
      WHERE (t."sourceType" = 'installment' AND t."sourceId" IN (SELECT "id" FROM "Installment" WHERE "contractId" = $1))
         OR (t."sourceType" = 'lease_payment' AND t."sourceId" IN (SELECT "id" FROM "LeasePayment" WHERE "contractId" = $1))
      ORDER BY t."createdAt", t."id"`,
    [contractId],
  );
  return rows.map((row) => row.kind);
}

export interface ReceiptRow {
  id: string;
  paymentId: string;
  pointOfSale: number;
  number: number;
  voidedAt: string | null;
  documentId: string | null;
}

export async function receiptOf(db: TestDb, paymentId: string): Promise<ReceiptRow> {
  const row = await db.one<{
    id: string;
    paymentId: string;
    pointOfSale: number;
    number: number;
    voidedAt: string | null;
    documentId: string | null;
  }>(
    `SELECT "id", "paymentId", "pointOfSale", "number", "voidedAt"::text AS "voidedAt", "documentId"
       FROM "Receipt" WHERE "paymentId" = $1`,
    [paymentId],
  );
  return row;
}

export const receiptLabel = (receipt: Pick<ReceiptRow, "pointOfSale" | "number">): string =>
  `R ${String(receipt.pointOfSale).padStart(4, "0")}-${String(receipt.number).padStart(8, "0")}`;

/**
 * Huella de B en las tablas de cobros (ademas de `fullFingerprint`): B no tiene la gestion y no debe tener ni una fila de cobros,
 * recibos, imputaciones, partes ni cajas, ni cambiar su salida a la cola.
 */
export async function collectionsFootprint(db: TestDb, tenantId: string): Promise<string> {
  const counts: Record<string, number> = {};
  for (const table of [
    "LeasePayment",
    "PaymentAllocation",
    "PaymentOwnerShare",
    "Receipt",
    "CashAccount",
    "Installment",
    "Alert",
  ]) {
    counts[table] = await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [tenantId]);
  }
  return JSON.stringify(counts);
}

// ---------------------------------------------------------------------------------------------------------------
// PDF del recibo: lo guarda el almacen FALSO de la API y el cargador de `support/documents-loader` lo vuelca a disco
// ---------------------------------------------------------------------------------------------------------------

/** Bytes del documento guardado con esa clave (`tenants/<tenantId>/documents/<id>`). */
export function storedDocument(storageKey: string): Buffer {
  const dir = `${featuresFile()}.docs`;
  return readFileSync(join(dir, encodeURIComponent(storageKey)));
}

/** Texto (una cadena con todas las paginas) del PDF del documento guardado con esa clave. */
export async function storedPdfText(storageKey: string): Promise<{ text: string; bytes: Buffer }> {
  const bytes = storedDocument(storageKey);
  expect(bytes.subarray(0, 5).toString("latin1"), "es un PDF").toBe("%PDF-");
  const { pages } = await extractPdfText(bytes);
  return { text: pages.join(" "), bytes };
}

/** Clave de almacenamiento del documento de un recibo (despues de pedir su PDF). */
export async function receiptStorageKey(db: TestDb, receiptId: string): Promise<string> {
  const row = await db.one<{ storageKey: string }>(
    `SELECT d."storageKey" FROM "Receipt" r JOIN "Document" d ON d."id" = r."documentId" AND d."tenantId" = r."tenantId"
      WHERE r."id" = $1`,
    [receiptId],
  );
  return row.storageKey;
}
