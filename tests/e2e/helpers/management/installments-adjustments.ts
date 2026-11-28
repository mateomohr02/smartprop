import { expect } from "../../fixtures";
import { envelope, type Api, type ApiResult } from "../../support/api";
import type { TestDb } from "../../support/db";
import {
  apiCreateLease,
  apiCreatePerson,
  apiCreateProperty,
  CONTRACTS_PATH,
  leaseBody,
  randomDni,
} from "./people-leases";
import { MANAGEMENT_BASE } from "./index";

/**
 * Ayudas de E2E-14c (gestion v1, GM3-12): cuotas (L15), ajustes por indice (L16) y alertas (L21) con navegador y el worker con reloj de
 * prueba. Los contratos se dan de alta por la API (el alta guiada se prueba en E2E-14b); aca se prueba lo que hacen los jobs y las
 * pantallas de cuotas, ajustes y alertas. Todo dato es ficticio.
 */

export const INSTALLMENTS_PATH = `${MANAGEMENT_BASE}/installments`;
export const ADJUSTMENTS_PATH = `${MANAGEMENT_BASE}/adjustments`;
export const ALERTS_PATH = `${MANAGEMENT_BASE}/alerts`;
export const ADMIN_INDEXES_PATH = "/api/v1/admin/indexes";

/** Zona de la segunda inmobiliaria con la feature (C): offset distinto al de A (Cordoba, UTC-3) para ver el corte de dia de cada una. */
export const TZ_TOKYO = "Asia/Tokyo";
export const TZ_CORDOBA = "America/Argentina/Cordoba";

// ---------------------------------------------------------------------------------------------------------------
// Fechas (dias de negocio como texto `AAAA-MM-DD`; nada de `Date` local del equipo)
// ---------------------------------------------------------------------------------------------------------------

/** Suma `days` a un dia `AAAA-MM-DD` (calendario, sin zona). */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Dia `n` (1 a 28) del mes de un periodo `AAAA-MM-01`. */
export function dayOf(period: string, n: number): string {
  return `${period.slice(0, 8)}${String(n).padStart(2, "0")}`;
}

/** Dia anterior al 1 de un periodo: el ultimo dia del mes anterior. */
export const lastDayBefore = (period: string): string => addDays(period, -1);

/** Dia 1 del mes que esta `months` meses de un periodo `AAAA-MM-01`. */
export function shiftMonth(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const shifted = new Date(Date.UTC(y!, m! - 1 + months, 1));
  return shifted.toISOString().slice(0, 10);
}

/** `2026-12-01` -> `dic 2026`, como lo muestra la interfaz (`formatPeriod`). */
export function periodLabel(period: string): string {
  const months = [
    "ene",
    "feb",
    "mar",
    "abr",
    "may",
    "jun",
    "jul",
    "ago",
    "sep",
    "oct",
    "nov",
    "dic",
  ];
  const [year, month] = period.split("-");
  return `${months[Number(month) - 1]!} ${year!}`;
}

/** `2026-12-01` -> `01/12/2026` (`formatLocalDay`). */
export function localDayLabel(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d!}/${m!}/${y!}`;
}

/** Dia local (`AAAA-MM-DD`) de un instante en una zona. */
export function localDayIn(timeZone: string, date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Hora local (0 a 23) de un instante en una zona. */
export function localHourIn(timeZone: string, date: Date): number {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit" })
    .formatToParts(date)
    .find((p) => p.type === "hour");
  return Number(part?.value);
}

// ---------------------------------------------------------------------------------------------------------------
// Alta de contratos activos por la API
// ---------------------------------------------------------------------------------------------------------------

export interface ActiveLease {
  id: string;
  number: number;
  propertyId: string;
  lesseeId: string;
  address: string;
}

export interface LeaseSetup {
  /** Token de un owner del tenant. */
  token: string;
  ownerPersonId: string;
  address: string;
  lesseeName: string;
  lesseeEmail?: string;
  terms: Record<string, unknown>;
}

/** Inquilino, inmueble (con el propietario al 100 %), contrato y activacion. */
export async function createActiveLease(api: Api, setup: LeaseSetup): Promise<ActiveLease> {
  const lessee = await apiCreatePerson(api, setup.token, {
    kind: "natural",
    name: setup.lesseeName,
    roles: ["lessee"],
    documentType: "dni",
    documentNumber: randomDni(),
    ...(setup.lesseeEmail ? { email: setup.lesseeEmail } : {}),
  });
  const propertyId = await apiCreateProperty(api, setup.token, setup.address, [
    { personId: setup.ownerPersonId, shareBp: 10_000 },
  ]);
  const created = await apiCreateLease(
    api,
    setup.token,
    leaseBody(propertyId, lessee.id, setup.terms),
  );
  // El primer periodo con cuota es el mes de inicio (retroactivo): asi el catch-up genera todos los periodos que ya corrieron.
  const startDate = String(setup.terms.startDate);
  const activated = await api.post(`${CONTRACTS_PATH}/${created.id}/activate`, {
    token: setup.token,
    data: { firstInstallmentPeriod: `${startDate.slice(0, 8)}01` },
  });
  expect(activated.status, JSON.stringify(activated.body)).toBe(200);
  return {
    id: created.id,
    number: created.number,
    propertyId,
    lesseeId: lessee.id,
    address: setup.address,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Lecturas de datos (rol `migrator`, sin RLS): verifican el efecto en la base
// ---------------------------------------------------------------------------------------------------------------

export interface InstallmentRow {
  id: string;
  periodMonth: string;
  dueDate: string;
  status: string;
  reviewReason: string | null;
  total: number;
  issueTransactionId: string | null;
}

export async function installmentRows(db: TestDb, leaseId: string): Promise<InstallmentRow[]> {
  const rows = await db.rows<Omit<InstallmentRow, "total"> & { total: string }>(
    `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS "periodMonth", to_char("dueDate",'YYYY-MM-DD') AS "dueDate",
            "status", "reviewReason", "totalAmount"::text AS "total", "issueTransactionId"
       FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth", "createdAt"`,
    [leaseId],
  );
  return rows.map((row) => ({ ...row, total: Number(row.total) }));
}

/** Cuotas no anuladas del contrato por periodo. */
export async function installmentByPeriod(
  db: TestDb,
  leaseId: string,
): Promise<Map<string, InstallmentRow>> {
  const map = new Map<string, InstallmentRow>();
  for (const row of await installmentRows(db, leaseId)) {
    if (row.status !== "void") map.set(row.periodMonth, row);
  }
  return map;
}

export interface LedgerLine {
  code: string;
  direction: string;
  amount: number;
  personId: string | null;
  contractId: string | null;
}

/** Movimientos de un asiento, en orden. */
export async function entriesOf(db: TestDb, transactionId: string): Promise<LedgerLine[]> {
  const rows = await db.rows<Omit<LedgerLine, "amount"> & { amount: string }>(
    `SELECT a."code", e."direction", e."amount"::text AS "amount", a."personId", a."contractId"
       FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
      WHERE e."transactionId" = $1 ORDER BY e."lineNo"`,
    [transactionId],
  );
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
}

/** Asiento de emision de una cuota: 1.4 del contrato al debe y 2.2 del propietario al haber (propietario al 100 %). */
export function expectedIssueEntries(
  leaseId: string,
  ownerPersonId: string,
  amount: number,
): LedgerLine[] {
  return [
    { code: "1.4", direction: "debit", amount, personId: null, contractId: leaseId },
    { code: "2.2", direction: "credit", amount, personId: ownerPersonId, contractId: null },
  ];
}

export interface AdjustmentRow {
  id: string;
  effectivePeriod: string;
  status: string;
  source: string;
  previousAmount: number;
  newAmount: number | null;
  startIndexE6: number | null;
  endIndexE6: number | null;
  skipReason: string | null;
  noticeSentAt: string | null;
}

export async function adjustmentRows(db: TestDb, leaseId: string): Promise<AdjustmentRow[]> {
  const rows = await db.rows<{
    id: string;
    effectivePeriod: string;
    status: string;
    source: string;
    previousAmount: string;
    newAmount: string | null;
    startIndexE6: string | null;
    endIndexE6: string | null;
    skipReason: string | null;
    noticeSentAt: string | null;
  }>(
    `SELECT "id", to_char("effectivePeriod",'YYYY-MM-DD') AS "effectivePeriod", "status", "source",
            "previousAmount"::text AS "previousAmount", "newAmount"::text AS "newAmount",
            "startIndexE6"::text AS "startIndexE6", "endIndexE6"::text AS "endIndexE6", "skipReason",
            "noticeSentAt"::text AS "noticeSentAt"
       FROM "RentAdjustment" WHERE "contractId" = $1 ORDER BY "effectivePeriod"`,
    [leaseId],
  );
  return rows.map((row) => ({
    ...row,
    previousAmount: Number(row.previousAmount),
    newAmount: row.newAmount === null ? null : Number(row.newAmount),
    startIndexE6: row.startIndexE6 === null ? null : Number(row.startIndexE6),
    endIndexE6: row.endIndexE6 === null ? null : Number(row.endIndexE6),
  }));
}

export async function currentRent(db: TestDb, leaseId: string): Promise<number> {
  const row = await db.one<{ rent: string }>(
    `SELECT "currentRentAmount"::text AS rent FROM "LeaseContract" WHERE "id" = $1`,
    [leaseId],
  );
  return Number(row.rent);
}

export interface AlertRow {
  id: string;
  type: string;
  severity: string;
  status: string;
  contractId: string | null;
  installmentId: string | null;
  data: Record<string, unknown>;
}

export async function alertRows(db: TestDb, tenantId: string): Promise<AlertRow[]> {
  return db.rows<AlertRow>(
    `SELECT "id", "type", "severity", "status", "contractId", "installmentId", "data"
       FROM "Alert" WHERE "tenantId" = $1 ORDER BY "createdAt", "id"`,
    [tenantId],
  );
}

/** Valores de un indice (global, sin tenant) por fecha. */
export async function indexValueRow(
  db: TestDb,
  series: "icl" | "ipc",
  valueDate: string,
): Promise<{ valueE6: number; source: string; loadedBy: string | null } | null> {
  const rows = await db.rows<{ valueE6: string; source: string; loadedBy: string | null }>(
    `SELECT "valueE6"::text AS "valueE6", "source", "loadedBy" FROM "IndexValue"
      WHERE "series" = $1 AND "valueDate" = $2`,
    [series, valueDate],
  );
  const row = rows[0];
  return row ? { valueE6: Number(row.valueE6), source: row.source, loadedBy: row.loadedBy } : null;
}

/** Cantidad de asientos del libro de un tenant. */
export async function transactionCount(db: TestDb, tenantId: string): Promise<number> {
  return db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [tenantId]);
}

// ---------------------------------------------------------------------------------------------------------------
// API del backoffice de indices
// ---------------------------------------------------------------------------------------------------------------

/** `PUT /admin/indexes/:series/:date` (el superadmin carga o corrige un valor). */
export function putIndexValue(
  api: Api,
  adminToken: string,
  series: "icl" | "ipc",
  valueDate: string,
  valueE6: number,
): Promise<ApiResult> {
  return api.put(`${ADMIN_INDEXES_PATH}/${series}/${valueDate}`, {
    token: adminToken,
    data: { valueE6 },
  });
}

export async function loadIndexValue(
  api: Api,
  adminToken: string,
  series: "icl" | "ipc",
  valueDate: string,
  valueE6: number,
): Promise<void> {
  const result = await putIndexValue(api, adminToken, series, valueDate, valueE6);
  expect(result.status, `${series} ${valueDate}: ${JSON.stringify(result.body)}`).toBe(200);
  expect(envelope(result).data).toMatchObject({ source: "manual", valueE6 });
}
