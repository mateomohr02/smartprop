import { createHash, randomUUID } from "node:crypto";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import { cbuCheckDigits, isValidCuit } from "@smartprop/shared";
import { Client } from "pg";
import { URLS } from "../../environment";
import { expect } from "../../fixtures";
import { envelope, type Api, type ApiResult } from "../../support/api";
import type { TestDb } from "../../support/db";
import { crespoId, propertyTypeId } from "../../support/inventory";
import { MANAGEMENT_BASE } from "./index";

/**
 * Ayudas de E2E-14b (gestion v1, GM2-10): personas, inmuebles con titulares, contratos y documentos por la API real, la
 * huella de B en las tablas de gestion y la lectura directa con el rol `app` (RLS activo) para SEC-19. Todo dato es ficticio.
 */

export const PEOPLE_PATH = `${MANAGEMENT_BASE}/people`;
export const CONTRACTS_PATH = `${MANAGEMENT_BASE}/contracts`;
export const DOCUMENTS_PATH = `${MANAGEMENT_BASE}/documents`;
export const PROPERTIES_MANAGED_PATH = `${MANAGEMENT_BASE}/properties/managed`;

/** Zona horaria de A (`test-seed`): los dias de negocio se calculan con ella. */
export const TZ_A = "America/Argentina/Cordoba";

/** Sufijo unico por corrida: nombres, direcciones y documentos no chocan entre corridas ni entre pruebas. */
export const uniq = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// ---------------------------------------------------------------------------------------------------------------
// Fechas (dia de negocio en la zona de A, no la del equipo que corre la prueba)
// ---------------------------------------------------------------------------------------------------------------

function dayIn(timeZone: string, date: Date): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(date)
    .split("-")
    .map(Number);
  return { y: parts[0]!, m: parts[1]!, d: parts[2]! };
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Hoy en la zona dada, `AAAA-MM-DD`. */
export function today(timeZone: string = TZ_A): string {
  const { y, m, d } = dayIn(timeZone, new Date());
  return `${String(y)}-${pad(m)}-${pad(d)}`;
}

/** Dia 1 del mes que esta `monthOffset` meses de hoy (puede ser negativo), `AAAA-MM-01`. */
export function monthStart(monthOffset: number, timeZone: string = TZ_A): string {
  const { y, m } = dayIn(timeZone, new Date());
  const shifted = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  return `${String(shifted.getUTCFullYear())}-${pad(shifted.getUTCMonth() + 1)}-01`;
}

// ---------------------------------------------------------------------------------------------------------------
// Documentos de identidad y CBU validos (con digito verificador) y otros que no lo son
// ---------------------------------------------------------------------------------------------------------------

const randomDigits = (n: number): string =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");

/** DNI de 8 digitos (no empieza con 0). */
export const randomDni = (): string => `${1 + Math.floor(Math.random() * 9)}${randomDigits(7)}`;

/** CUIT valido (prefijo vigente y digito verificador modulo 11). */
export function randomCuit(prefix = "30"): string {
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  for (;;) {
    const base = `${prefix}${randomDigits(8)}`;
    const sum = [...base].reduce((acc, digit, i) => acc + Number(digit) * weights[i]!, 0);
    const check = 11 - (sum % 11);
    if (check === 10) continue; // no existe CUIT con ese cuerpo
    const cuit = `${base}${String(check === 11 ? 0 : check)}`;
    if (isValidCuit(cuit)) return cuit;
  }
}

/** Mismo CUIT con el ultimo digito cambiado: el digito verificador deja de coincidir. */
export function withBadCheckDigit(cuit: string): string {
  const last = Number(cuit.slice(-1));
  return `${cuit.slice(0, -1)}${String((last + 1) % 10)}`;
}

/** CBU de 22 digitos con sus dos digitos verificadores (banco 011, sucursal 0001). */
export function randomCbu(): string {
  const data20 = `0110001${randomDigits(13)}`;
  const check = cbuCheckDigits(data20);
  return `${data20.slice(0, 7)}${String(check.branch)}${data20.slice(7)}${String(check.account)}`;
}

/** Mismo CBU con el ultimo digito cambiado. */
export const withBadCbu = withBadCheckDigit;

// ---------------------------------------------------------------------------------------------------------------
// Datos por la API (los hace el rol que corresponde: el token lo elige la prueba)
// ---------------------------------------------------------------------------------------------------------------

export interface ApiPerson {
  id: string;
  name: string;
}

export async function apiCreatePerson(
  api: Api,
  token: string,
  body: Record<string, unknown>,
): Promise<ApiPerson> {
  const result = await api.post(PEOPLE_PATH, { token, data: body });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return envelope(result).data as ApiPerson;
}

/** Inmueble de la cartera (sin publicacion: D12), con un solo titular al 100 % si se pide. */
export async function apiCreateProperty(
  api: Api,
  token: string,
  address: string,
  ownerIds: Array<{ personId: string; shareBp: number }> = [],
): Promise<string> {
  const property = await api.post("/api/v1/properties", {
    token,
    data: {
      propertyTypeId: await propertyTypeId(api, token),
      localityId: await crespoId(api, token),
      address,
      coveredM2: 60,
    },
  });
  expect(property.status, JSON.stringify(property.body)).toBe(201);
  const id = (envelope(property).data as { id: string }).id;
  if (ownerIds.length > 0) {
    const owners = await api.put(`${MANAGEMENT_BASE}/properties/${id}/owners`, {
      token,
      data: { owners: ownerIds },
    });
    expect(owners.status, JSON.stringify(owners.body)).toBe(200);
  }
  return id;
}

/** Cuerpo valido de `POST /contracts` (centavos y basis points); cada prueba pisa lo que necesita. */
export function leaseBody(
  propertyId: string,
  lesseeId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    propertyId,
    lesseeId,
    regime: "dnu70_2023",
    startDate: monthStart(-2),
    endDate: monthStart(22),
    currency: "ARS",
    baseRentAmount: 15_000_000,
    indexType: "ipc",
    adjustEveryMonths: 3,
    dueDay: 10,
    ...overrides,
  };
}

export async function apiPostLease(
  api: Api,
  token: string,
  body: Record<string, unknown>,
): Promise<ApiResult> {
  return api.post(CONTRACTS_PATH, { token, data: body });
}

export async function apiCreateLease(
  api: Api,
  token: string,
  body: Record<string, unknown>,
): Promise<{ id: string; number: number }> {
  const result = await apiPostLease(api, token, body);
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return envelope(result).data as { id: string; number: number };
}

/** Caja de fondos de terceros en la base de A (la UI de cajas llega con GM4). */
export async function seedThirdPartyCash(
  db: TestDb,
  tenantId: string,
  name: string,
  currency = "ARS",
  custody: "third_party" | "own" = "third_party",
): Promise<string> {
  const row = await db.one<{ id: string }>(
    `INSERT INTO "CashAccount" ("tenantId", "name", "kind", "custody", "currency")
     VALUES ($1, $2, 'bank', $3, $4) RETURNING "id"`,
    [tenantId, name, custody, currency],
  );
  return row.id;
}

// ---------------------------------------------------------------------------------------------------------------
// Documentos: subida multipart por la API (el cliente `api` solo manda JSON)
// ---------------------------------------------------------------------------------------------------------------

/** PDF minimo con un marcador unico (los primeros bytes son `%PDF-`, que es lo que verifica la API). */
export function pdfBytes(marker: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${marker}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
    "utf8",
  );
}

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export async function apiUploadDocument(
  playwright: PlaywrightWorkerArgs["playwright"],
  token: string,
  fields: { kind: string; ownerType: string; ownerId: string },
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<ApiResult> {
  const context = await playwright.request.newContext({ baseURL: URLS.api });
  try {
    const response = await context.post(DOCUMENTS_PATH, {
      headers: { authorization: `Bearer ${token}` },
      multipart: { ...fields, file },
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status(), body, headers: response.headers(), setCookies: {} };
  } finally {
    await context.dispose();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Dinero: operaciones de deposito con `Idempotency-Key`
// ---------------------------------------------------------------------------------------------------------------

export const newKey = (): string => randomUUID();

export function depositCall(
  api: Api,
  token: string,
  leaseId: string,
  action: "receive" | "return",
  data: unknown,
  key: string | null,
): Promise<ApiResult> {
  return api.post(`${CONTRACTS_PATH}/${leaseId}/deposit/${action}`, {
    token,
    data,
    ...(key !== null ? { headers: { "idempotency-key": key } } : {}),
  });
}

/** Saldo (debito menos credito, en centavos) de una cuenta del libro de A, por su codigo y su sub-cuenta. */
export async function ledgerBalance(
  db: TestDb,
  tenantId: string,
  filter: { code: string; contractId?: string; cashAccountId?: string; personId?: string },
): Promise<{ debit: number; credit: number; net: number }> {
  const row = await db.one<{ debit: string; credit: string }>(
    `SELECT coalesce(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)::text AS debit,
            coalesce(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)::text AS credit
       FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
      WHERE e."tenantId" = $1 AND a."code" = $2
        AND ($3::uuid IS NULL OR a."contractId" = $3)
        AND ($4::uuid IS NULL OR a."cashAccountId" = $4)
        AND ($5::uuid IS NULL OR a."personId" = $5)`,
    [
      tenantId,
      filter.code,
      filter.contractId ?? null,
      filter.cashAccountId ?? null,
      filter.personId ?? null,
    ],
  );
  const debit = Number(row.debit);
  const credit = Number(row.credit);
  return { debit, credit, net: debit - credit };
}

/** Debitos y creditos totales del libro de A: el libro entero balancea (INV-01). */
export async function ledgerTotals(
  db: TestDb,
  tenantId: string,
): Promise<{ debit: number; credit: number; transactions: number }> {
  const row = await db.one<{ debit: string; credit: string; transactions: string }>(
    `SELECT coalesce(sum("amount") FILTER (WHERE "direction" = 'debit'), 0)::text AS debit,
            coalesce(sum("amount") FILTER (WHERE "direction" = 'credit'), 0)::text AS credit,
            (SELECT count(*) FROM "LedgerTransaction" WHERE "tenantId" = $1)::text AS transactions
       FROM "LedgerEntry" WHERE "tenantId" = $1`,
    [tenantId],
  );
  return {
    debit: Number(row.debit),
    credit: Number(row.credit),
    transactions: Number(row.transactions),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Huella de un tenant espectador en las tablas de gestion
// ---------------------------------------------------------------------------------------------------------------

const MANAGEMENT_TABLES = [
  "Person",
  "PropertyOwner",
  "LeaseContract",
  "LeaseContractOwner",
  "LeaseContractGuarantor",
  "ContractLineTemplate",
  "Document",
  "CashAccount",
  "LedgerAccount",
  "LedgerTransaction",
  "LedgerEntry",
  "ManagementSettings",
  "ManagementSequence",
] as const;

/** Filas del tenant en cada tabla de gestion (con el rol `migrator`): dos huellas iguales = el tenant no cambio. */
export async function managementFootprint(db: TestDb, tenantId: string): Promise<string> {
  const counts: Record<string, number> = {};
  for (const table of MANAGEMENT_TABLES) {
    counts[table] = await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [tenantId]);
  }
  return JSON.stringify(counts);
}

/** Huella completa de B: la de siempre (usuarios, auditoria, outbox...) mas las tablas de gestion. */
export async function fullFingerprint(db: TestDb, tenantId: string): Promise<string> {
  return `${await db.fingerprint(tenantId)}|${await managementFootprint(db, tenantId)}`;
}

/**
 * SEC-19 (parte directa): con el rol `app` (RLS activo) y `app.role = 'superadmin'`, con o sin `app.audit_tenant_id`, las tablas de
 * gestion devuelven 0 filas. Devuelve las filas visibles por tabla.
 */
export async function superadminVisibleRows(
  appUri: string,
  tenantId: string,
  tables: readonly string[],
  withAuditTenant: boolean,
): Promise<Record<string, number>> {
  const client = new Client({ connectionString: appUri });
  await client.connect();
  const out: Record<string, number> = {};
  try {
    for (const table of tables) {
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.role', 'superadmin', true)");
        if (withAuditTenant) {
          await client.query("SELECT set_config('app.audit_tenant_id', $1, true)", [tenantId]);
        }
        try {
          const result = await client.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM "${table}"`,
          );
          out[table] = Number(result.rows[0]?.n ?? 0);
        } catch (error) {
          // 42501 = sin permiso sobre la tabla: tampoco ve ninguna fila (es la defensa en profundidad de D20).
          if ((error as { code?: string }).code !== "42501") throw error;
          out[table] = 0;
        }
      } finally {
        await client.query("ROLLBACK");
      }
    }
  } finally {
    await client.end();
  }
  return out;
}
