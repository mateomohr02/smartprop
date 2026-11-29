import { randomUUID } from "node:crypto";
import {
  CashAccountDtoSchema,
  CashTransferDtoSchema,
  CoverageDtoSchema,
  ExpenseDtoSchema,
  SettlementDetailDtoSchema,
  type CashTransferDto,
  type CoverageCurrencyDto,
  type ExpenseDto,
  type SettlementDetailDto,
} from "@smartprop/shared";
import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import { extractPdfText } from "../../test-utils/pdf-text.js";
import { entriesByKey, type EntryRow } from "./payments-golden-kit.js";

/**
 * Ayudas de los casos de oro de GM5 (CO-04 y el retiro de CO-03): todo por la API real del panel con el ALMACEN FALSO de documentos
 * (la emision de una liquidacion genera su PDF) y la lectura del libro como `migrator`. NO calculan ningun importe: los importes de
 * cada caso van escritos a mano, del documento `docs/gestion-casos-de-oro.md`.
 */
export const MGMT = "/api/v1/management";

export type As = "ownerA" | "adminA" | "agentA" | "ownerB";

export interface SettlementsWorld {
  g: GoldenWorld;
  /** La app de produccion con el almacen falso de documentos (la del mundo de oro no lo tiene: emitir daria 503). */
  app: Express;
  storage: FakeDocumentStorage;
  close(): Promise<void>;
}

export async function startSettlementsWorld(): Promise<SettlementsWorld> {
  const g = await startGoldenWorld();
  const storage = new FakeDocumentStorage(g.h.clock);
  const { app } = g.h.build({}, undefined, { documents: { storage } });
  return { g, app, storage, close: () => g.close() };
}

const key = (): string => `key-${randomUUID()}`;

/** Pedidos del panel como un usuario del tenant A (o B). `idem` agrega la cabecera `Idempotency-Key`. */
export function client(sw: SettlementsWorld) {
  const headers = (as: As) => sw.g.as(as);
  return {
    get: (as: As, url: string) => request(sw.app).get(url).set(headers(as)),
    post: (as: As, url: string, body: object = {}, idem?: string | true) => {
      const req = request(sw.app).post(url).set(headers(as));
      if (idem !== undefined) req.set("Idempotency-Key", idem === true ? key() : idem);
      return req.send(body);
    },
    put: (as: As, url: string, body: object) =>
      request(sw.app).put(url).set(headers(as)).send(body),
  };
}
export type Client = ReturnType<typeof client>;

export interface Person {
  id: string;
  name: string;
}

export async function createPerson(
  c: Client,
  name: string,
  roles: readonly string[],
  extra: Record<string, unknown> = {},
): Promise<Person> {
  const res = await c.post("ownerA", `${MGMT}/people`, { kind: "natural", name, roles, ...extra });
  expect(res.status, res.text).toBe(201);
  return { id: res.body.data.id as string, name };
}

/**
 * Crea dos propietarios tales que el primero (`first`, el de menor `personId`) sea el que el documento nombra primero. El reparto
 * (`splitByShares`) y el orden de los movimientos del asiento siguen el `personId`: el documento supone a Garcia primero. Las personas
 * sobrantes (si el azar de los uuid obliga a repetir) quedan sin contrato.
 */
export async function createOwnersInOrder(
  c: Client,
  names: { first: string; second: string },
  firstExtra: Record<string, unknown> = {},
): Promise<{ first: Person; second: Person }> {
  const second = await createPerson(c, names.second, ["owner"]);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const first = await createPerson(c, names.first, ["owner"], firstExtra);
    if (first.id < second.id) return { first, second };
  }
  throw new Error("no se pudo obtener un propietario con menor id tras 40 intentos");
}

export interface TwoOwnerLease {
  contractId: string;
  propertyId: string;
  lesseeId: string;
  first: Person;
  second: Person;
}

/** Inmueble con dos titulares (60 / 40), inquilino, contrato por la API y su activacion. */
export async function createTwoOwnerLease(
  sw: SettlementsWorld,
  c: Client,
  options: {
    owners: { first: Person; second: Person };
    lesseeName: string;
    contract: Record<string, unknown>;
  },
): Promise<TwoOwnerLease> {
  const { first, second } = options.owners;
  const lessee = await createPerson(c, options.lesseeName, ["lessee"]);
  const propertyId = await sw.g.iw.createProperty("ownerA");
  const owners = await c.put("ownerA", `${MGMT}/properties/${propertyId}/owners`, {
    owners: [
      { personId: first.id, shareBp: 6_000 },
      { personId: second.id, shareBp: 4_000 },
    ],
  });
  expect(owners.status, owners.text).toBe(200);
  const created = await c.post("ownerA", `${MGMT}/contracts`, {
    propertyId,
    lesseeId: lessee.id,
    currency: "ARS",
    dueDay: 10,
    lateFeeDailyBp: 0,
    lateFeeDestination: "owner",
    adminFeeBase: "rent",
    ...options.contract,
  });
  expect(created.status, created.text).toBe(201);
  const contractId = created.body.data.id as string;
  const activated = await c.post("ownerA", `${MGMT}/contracts/${contractId}/activate`, {});
  expect(activated.status, activated.text).toBe(200);
  return { contractId, propertyId, lesseeId: lessee.id, first, second };
}

export async function createCashAccount(
  c: Client,
  over: {
    name: string;
    custody: "third_party" | "own";
    kind?: "cash" | "bank";
    currency?: "ARS" | "USD";
  },
): Promise<string> {
  const res = await c.post("ownerA", `${MGMT}/cash-accounts`, {
    kind: "bank",
    currency: "ARS",
    ...over,
  });
  expect(res.status, res.text).toBe(201);
  return CashAccountDtoSchema.parse(res.body.data).id;
}

/** Los movimientos de un asiento como `[cuenta, lado, importe, dueño]`, en el orden del asiento; el dueño sale de las etiquetas. */
export async function labeledEntries(
  g: GoldenWorld,
  idempotencyKey: string,
  labels: ReadonlyMap<string, string>,
): Promise<[string, string, string, string][]> {
  const rows: EntryRow[] = await entriesByKey(g, idempotencyKey);
  return rows.map((r) => [
    r.code,
    r.direction,
    r.amount,
    labels.get(r.personId ?? r.contractId ?? r.cashAccountId ?? "") ?? "-",
  ]);
}

/** Las filas del documento como `[cuenta, lado, importe, dueño]` (importes en centavos, como texto). */
export const doc = (
  ...rows: readonly (readonly [string, "debit" | "credit", number, string])[]
): [string, string, string, string][] =>
  rows.map(([code, side, amount, owner]) => [code, side, String(amount), owner]);

/** Debe = Haber del documento (el control que cierra cada tabla). */
export function expectDocumentBalanced(
  rows: readonly (readonly [string, string, string, string])[],
  label: string,
): void {
  const sum = (side: string) =>
    rows.filter((r) => r[1] === side).reduce((total, r) => total + BigInt(r[2]), 0n);
  expect(sum("debit"), `${label}: el documento cuadra (Debe = Haber)`).toBe(sum("credit"));
}

export const parseSettlement = (res: { body: { data: unknown } }): SettlementDetailDto =>
  SettlementDetailDtoSchema.parse(res.body.data);
export const parseExpense = (res: { body: { data: unknown } }): ExpenseDto =>
  ExpenseDtoSchema.parse(res.body.data);
export const parseTransfer = (res: { body: { data: unknown } }): CashTransferDto =>
  CashTransferDtoSchema.parse(res.body.data);

export async function coverage(
  c: Client,
  currency: "ARS" | "USD" = "ARS",
): Promise<CoverageCurrencyDto> {
  const res = await c.get("ownerA", `${MGMT}/cash/coverage`);
  expect(res.status, res.text).toBe(200);
  const found = CoverageDtoSchema.parse(res.body.data).currencies.find(
    (x) => x.currency === currency,
  );
  if (!found) throw new Error(`la cobertura no trae la moneda ${currency}`);
  return found;
}

/** Texto del PDF (todas las paginas) de la liquidacion, leido del almacen falso. */
export async function settlementPdfText(
  sw: SettlementsWorld,
  settlementId: string,
): Promise<string> {
  const docs = await sw.g.q<{ storageKey: string }>(
    `SELECT "storageKey" FROM "Document" WHERE "ownerType" = 'owner_settlement' AND "ownerId" = $1 AND "status" = 'available'
      ORDER BY "createdAt", "id" LIMIT 1`,
    [settlementId],
  );
  expect(docs, "la liquidacion tiene su PDF").toHaveLength(1);
  const file = sw.storage.files.get(docs[0]!.storageKey);
  expect(file, "el PDF esta en el almacen").toBeDefined();
  return (await extractPdfText(file!.body)).pages.join(" ");
}

/**
 * Junta las filas de la MISMA cuenta, lado y dueño y las ordena. El documento escribe una fila de `2.7` por propietario en el cobro
 * con copropietarios (CO-04 · B filas 5 y 8: 1.800.000 y 1.200.000); el libro guarda UNA sola fila de `2.7` (la cuenta es unica por
 * tenant) con la suma, 3.000.000. Mismo contenido contable, distinta presentacion: HALLAZGO GM5-11-H3 (documento). Solo se usa para
 * ese asiento, y la prueba afirma ademas la fila unica del libro.
 */
export function mergedByAccount(
  rows: readonly (readonly [string, string, string, string])[],
): [string, string, string, string][] {
  const merged = new Map<string, bigint>();
  for (const [code, side, amount, owner] of rows) {
    const id = `${code}|${side}|${owner}`;
    merged.set(id, (merged.get(id) ?? 0n) + BigInt(amount));
  }
  return [...merged.entries()]
    .map(([id, amount]): [string, string, string, string] => {
      const [code, side, owner] = id.split("|") as [string, string, string];
      return [code, side, amount.toString(), owner];
    })
    .sort((a, b) => a.join("|").localeCompare(b.join("|")));
}
