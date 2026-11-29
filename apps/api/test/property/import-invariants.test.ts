import { ImportPreviewDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { createManagementImportHandler } from "../../src/worker/handlers/management-import.handler.js";
import { buildCsv, type SheetRows } from "../../test-utils/import-fixtures.js";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import { createPrng, type Prng } from "../../test-utils/prng.js";
import { MGMT } from "../golden/payments-golden-kit.js";

/**
 * PROPIEDADES DE LA IMPORTACION (GM6-09; FUN-27, L20-13..15; INV-01, INV-04, INV-06, INV-07, INV-08, INV-14). Planillas ALEATORIAS pero
 * validas (semillas fijas: la corrida que falla se reproduce con el numero de semilla del nombre) se importan por la API y el worker
 * reales sobre Postgres con RLS, y se verifica contra un MODELO independiente calculado en la prueba (no con el codigo de produccion):
 *
 *  - aplicar deja el libro BALANCEADO: cada asiento por moneda, y la suma de cada moneda en 0 (INV-01);
 *  - los saldos coinciden con la planilla: cada caja con su monto, cada propietario (2.1) con su saldo, cada deposito (2.3) y cada
 *    contrato con la suma de sus cuotas en 1.4; el patrimonio (3.1) es cajas menos pasivos; y 1.4 = 2.2 (INV-06);
 *  - los titulares suman 10000 por inmueble y contrato (INV-08) y las cajas de terceros cubren a los terceros (INV-07);
 *  - aplicar DOS veces no duplica nada: volver a correr el job no reclama nada, volver a subir el archivo es 409 y el libro queda igual;
 *  - aplicar es TODO O NADA: si algo cambia entre la vista previa y la aplicacion (una persona del archivo aparece antes), el trabajo
 *    termina `failed` y no queda NINGUNA fila del archivo ni asiento alguno, aunque ya se hubieran escrito las filas anteriores;
 *  - ni el outbox ni el `AuditLog` guardan ningun nombre ni documento de la planilla (INV-14).
 */
const IMPORTS = `${MGMT}/imports`;
const SEEDS = [11, 2027, 31_337, 424_242, 8_675_309] as const;

interface Planilla {
  sheets: SheetRows;
  documents: string[];
  names: string[];
  /** Por moneda: lo que la planilla pide asentar, en centavos. */
  model: Record<string, { cash: number; owners: number; deposits: number; installments: number }>;
  /** Saldo esperado por cuenta (`codigo|moneda|sujeto`), sin el reparto 2.2 entre titulares (depende del redondeo, CO-04b). */
  expected: Record<string, number>;
}

const cents = (value: number): string =>
  `${String(Math.floor(value / 100))}.${String(value % 100).padStart(2, "0")}`;
const CURRENCIES = ["ARS", "USD"] as const;

/** Una planilla valida aleatoria, con documentos y nombres unicos por semilla (el mundo se comparte entre las semillas). */
function generate(prng: Prng, seed: number): Planilla {
  const documents: string[] = [];
  const names: string[] = [];
  let counter = 0;
  const nextDoc = (): string => {
    counter += 1;
    const value = String(40_000_000 + (seed % 9) * 1_000_000 + counter * 7 + (seed % 1000));
    documents.push(value);
    return value;
  };
  const person = (role: string, label: string): Record<string, string> => {
    const name = `Persona ${label} semilla ${String(seed)} n${String(counter + 1)}`;
    names.push(name);
    return {
      name,
      kind: "fisica",
      roles: role,
      documentType: "dni",
      documentNumber: nextDoc(),
    };
  };
  const people: Record<string, string>[] = [];
  const properties: Record<string, string>[] = [];
  const contracts: Record<string, string>[] = [];
  const openingLessee: Record<string, string>[] = [];
  const openingOwner: Record<string, string>[] = [];
  const openingDeposit: Record<string, string>[] = [];
  const openingCash: Record<string, string>[] = [];
  const model: Planilla["model"] = {};
  const expected: Record<string, number> = {};
  const bucket = (currency: string) =>
    (model[currency] ??= { cash: 0, owners: 0, deposits: 0, installments: 0 });

  const owners: { doc: string }[] = [];
  const ownerCount = prng.int(1, 3);
  for (let i = 0; i < ownerCount; i += 1) {
    const p = person("propietario", "propietaria");
    people.push(p);
    owners.push({ doc: p.documentNumber! });
  }
  const contractCount = prng.int(1, 3);
  for (let c = 0; c < contractCount; c += 1) {
    const lessee = person("inquilino", "inquilina");
    people.push(lessee);
    const ref = `S${String(seed)}-C${String(c)}`;
    const propRef = `S${String(seed)}-P${String(c)}`;
    const first = prng.pick(owners);
    const second =
      owners.length > 1 && prng.chance(0.5)
        ? prng.pick(owners.filter((o) => o !== first))
        : undefined;
    const share = second ? prng.int(10, 90) : 100;
    properties.push({
      ref: propRef,
      address: `Calle de la semilla ${String(seed)} numero ${String(100 + c)}`,
      propertyType: "departamento",
      owner1DocumentType: "dni",
      owner1DocumentNumber: first.doc,
      owner1ShareBp: String(share),
      ...(second
        ? {
            owner2DocumentType: "dni",
            owner2DocumentNumber: second.doc,
            owner2ShareBp: String(100 - share),
          }
        : {}),
    });
    const currency = prng.pick(CURRENCIES);
    const deposit = prng.chance(0.6) ? prng.int(1, 900_000) * 100 : 0;
    contracts.push({
      ref,
      propertyRef: propRef,
      lesseeDocumentType: "dni",
      lesseeDocumentNumber: lessee.documentNumber!,
      regime: "dnu_70_2023",
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      currency,
      baseRentAmount: cents(prng.int(10_000, 900_000) * 100),
      indexType: "ipc",
      adjustEveryMonths: "3",
      lastAdjustmentOn: "2026-07-01",
      dueDay: String(prng.int(1, 28)),
      lateFeeDailyBp: "0",
      lateFeeDestination: "propietario",
      adminFeeBp: String(prng.int(0, 10)),
      adminFeeBase: "alquiler",
      depositAmount: deposit > 0 ? cents(deposit) : "",
      firstInstallmentPeriod: "",
    });
    const months = prng
      .shuffle(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"])
      .slice(0, prng.int(0, 3));
    let owed = 0;
    for (const month of months) {
      const amount = prng.int(10_000, 900_000) * 100 + prng.int(0, 99);
      openingLessee.push({
        contractRef: ref,
        periodMonth: month,
        dueDate: `${month}-10`,
        amount: cents(amount),
      });
      owed += amount;
    }
    if (owed > 0) {
      expected[`1.4|${currency}|${ref}`] = owed;
      bucket(currency).installments += owed;
    }
    if (deposit > 0) {
      openingDeposit.push({ contractRef: ref, amount: cents(deposit) });
      expected[`2.3|${currency}|${ref}`] = -deposit;
      bucket(currency).deposits += deposit;
    }
  }
  // Saldos de propietarios (por moneda, no siempre).
  for (const owner of owners) {
    for (const currency of CURRENCIES) {
      if (!prng.chance(0.5)) continue;
      const amount = prng.int(1, 500_000) * 100 + prng.int(0, 99);
      openingOwner.push({
        ownerDocumentType: "dni",
        ownerDocumentNumber: owner.doc,
        currency,
        amount: cents(amount),
      });
      expected[`2.1|${currency}|${owner.doc}`] = -amount;
      bucket(currency).owners += amount;
    }
  }
  // Cajas: la de terceros cubre a los terceros (saldos de propietarios y depositos) con un excedente; una propia opcional.
  for (const currency of CURRENCIES) {
    const b = model[currency];
    if (!b) continue;
    const thirdParties = b.owners + b.deposits;
    const surplus = prng.int(0, 5_000_00);
    const bankAmount = thirdParties + surplus;
    const bankName = `Banco ${currency} S${String(seed)}`;
    if (bankAmount > 0) {
      openingCash.push({
        name: bankName,
        kind: "banco",
        custody: "terceros",
        currency,
        amount: cents(bankAmount),
        bankName: "Banco Nación",
        accountLast4: "1234",
      });
      expected[`1.2|${currency}|${bankName}`] = bankAmount;
      b.cash += bankAmount;
    }
    if (prng.chance(0.5)) {
      const own = prng.int(1, 50_000) * 100;
      const cashName = `Caja ${currency} S${String(seed)}`;
      openingCash.push({
        name: cashName,
        kind: "efectivo",
        custody: "propia",
        currency,
        amount: cents(own),
      });
      expected[`1.1|${currency}|${cashName}`] = own;
      b.cash += own;
    }
    // Patrimonio: cajas - pasivos (en el modelo, sin tocar el codigo de produccion).
    const equity = b.cash - b.owners - b.deposits;
    if (equity !== 0) expected[`3.1|${currency}|-`] = -equity;
  }
  return {
    sheets: {
      people,
      properties,
      contracts,
      opening_lessee: openingLessee,
      opening_owner: openingOwner,
      opening_deposit: openingDeposit,
      opening_cash: openingCash,
    },
    documents,
    names,
    model,
    expected,
  };
}

describe("importacion · propiedades de aplicar una planilla (FUN-27, INV-01, INV-04, INV-06..08, INV-14)", () => {
  let g: GoldenWorld;

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    await g.h.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
    g.at("2026-11-11T12:00:00Z");
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  const A = () => g.h.seed.a.id;
  /** La subida tiene un tope de 10 por hora y tenant (SEC-31): cada caso empieza una hora despues, con el reloj de la prueba. */
  const nextHour = (): void => g.h.clock.advance(61 * 60_000);
  const work = () =>
    createOutboxRunner({
      sequelize: g.h.sequelize,
      registry: new HandlerRegistry().register(
        "management_import",
        createManagementImportHandler({
          sequelize: g.h.sequelize,
          logger: { info() {}, warn() {}, error() {} },
          maxAttempts: 3,
        }),
      ),
      jitter: () => 0,
      config: { maxAttempts: 3, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
    }).runOnce(g.h.clock, { tenantIds: [A()] });

  const upload = (sheets: SheetRows) =>
    request(g.app)
      .post(IMPORTS)
      .set(g.as("ownerA"))
      .attach("file", buildCsv(sheets), { filename: "planilla-propiedad.csv" });
  const confirm = (id: string) =>
    request(g.app).post(`${IMPORTS}/${id}/confirm`).set(g.as("ownerA")).send({});

  /**
   * Neto (Debe - Haber, centavos) por cuenta (`codigo|moneda|sujeto`) de los asientos de UNA importacion: la apertura (clave
   * `import:<trabajo>:opening:<moneda>`) y el asiento A de cada cuota que creo. Las cuentas del tenant (3.1, 2.7...) se comparten entre
   * semillas: por eso se mide por asiento y no por cuenta nueva.
   */
  async function netsOfJob(jobId: string): Promise<Record<string, number>> {
    const rows = await g.q<{ code: string; currency: string; subject: string; net: string }>(
      `SELECT a."code", a."currency",
              COALESCE(p."documentNumber", c."ref", ca."name", '-') AS subject,
              sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END)::text AS net
         FROM "LedgerTransaction" t
         JOIN "LedgerEntry" e ON e."transactionId" = t."id" AND e."tenantId" = t."tenantId"
         JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
         LEFT JOIN "Person" p ON p."id" = a."personId"
         LEFT JOIN LATERAL (
              SELECT ir."data"->>'ref' AS ref FROM "ImportRow" ir
               WHERE ir."tenantId" = a."tenantId" AND ir."jobId" = $2 AND ir."createdEntityId" = a."contractId" LIMIT 1
         ) c ON a."contractId" IS NOT NULL
         LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId"
        WHERE t."tenantId" = $1
          AND (t."idempotencyKey" LIKE 'import:' || $2::text || ':opening:%'
               OR t."sourceId" IN (SELECT ir."createdEntityId" FROM "ImportRow" ir
                                    WHERE ir."jobId" = $2 AND ir."createdEntityType" = 'installment'))
        GROUP BY a."id", 1, 2, 3`,
      [A(), jobId],
    );
    const out: Record<string, number> = {};
    for (const row of rows) {
      const key = `${row.code}|${row.currency}|${row.subject}`;
      out[key] = (out[key] ?? 0) + Number(row.net);
    }
    return out;
  }
  const footprint = async (): Promise<Record<string, number>> => {
    const out: Record<string, number> = {};
    for (const table of [
      "Person",
      "Property",
      "PropertyOwner",
      "LeaseContract",
      "LeaseContractOwner",
      "Installment",
      "InstallmentLine",
      "CashAccount",
      "LedgerAccount",
      "LedgerTransaction",
      "LedgerEntry",
      "Alert",
    ]) {
      out[table] = Number(
        (
          await g.q<{ n: string }>(
            `SELECT count(*)::text AS n FROM "${table}" WHERE "tenantId" = $1`,
            [A()],
          )
        )[0]!.n,
      );
    }
    return out;
  };

  for (const seed of SEEDS) {
    it(`semilla ${String(seed)} · aplicar deja el libro balanceado y los saldos de la planilla, y aplicar dos veces no duplica`, async () => {
      nextHour();
      const planilla = generate(createPrng(seed), seed);
      const bBefore = await g.snapshotB();
      const preview = ImportPreviewDtoSchema.parse((await upload(planilla.sheets)).body.data);
      expect(preview.job.rowsError, JSON.stringify(preview.job.summary)).toBe(0);
      const confirmed = await confirm(preview.job.id);
      expect(confirmed.status, confirmed.text).toBe(200);
      g.h.clock.advance(60_000);
      expect(await work()).toMatchObject({ claimed: 1, done: 1 });

      // --- INV-01: cada asiento balancea por moneda, y la suma de cada moneda es cero.
      expect(
        await g.q(
          `SELECT "transactionId","currency" FROM "LedgerEntry" WHERE "tenantId" = $1 GROUP BY 1, 2
            HAVING sum(CASE "direction" WHEN 'debit' THEN "amount" ELSE -"amount" END) <> 0`,
          [A()],
        ),
        "asientos desbalanceados",
      ).toEqual([]);

      // --- saldos de la planilla (modelo independiente) y patrimonio.
      const n = await netsOfJob(preview.job.id);
      const withoutShares = Object.fromEntries(
        Object.entries(n).filter(([key]) => !key.startsWith("2.2|")),
      );
      expect(withoutShares).toEqual(planilla.expected);
      for (const currency of CURRENCIES) {
        const total = Object.entries(n)
          .filter(([key]) => key.split("|")[1] === currency)
          .reduce((sum, [, value]) => sum + value, 0);
        expect(total, `la moneda ${currency} no suma cero`).toBe(0);
        // INV-06: con todas las cuotas emitidas y sin cobros, 1.4 = 2.2.
        const receivable = Object.entries(n)
          .filter(([key]) => key.startsWith("1.4|") && key.split("|")[1] === currency)
          .reduce((sum, [, value]) => sum + value, 0);
        const shares = Object.entries(n)
          .filter(([key]) => key.startsWith("2.2|") && key.split("|")[1] === currency)
          .reduce((sum, [, value]) => sum + value, 0);
        expect(receivable + shares, `1.4 = 2.2 en ${currency}`).toBe(0);
        // INV-07: las cajas de terceros cubren los saldos de propietarios y depositos.
        const thirdPartyCash = Object.entries(n)
          .filter(([key]) => key.startsWith("1.2|") && key.split("|")[1] === currency)
          .reduce((sum, [, value]) => sum + value, 0);
        const liabilities = -Object.entries(n)
          .filter(([key]) => /^(2\.1|2\.3)\|/.test(key) && key.split("|")[1] === currency)
          .reduce((sum, [, value]) => sum + value, 0);
        expect(thirdPartyCash, `cobertura de terceros en ${currency}`).toBeGreaterThanOrEqual(
          liabilities,
        );
      }
      // INV-04: el saldo de cada cuenta de la vista es la suma de sus movimientos.
      expect(
        await g.q(
          `SELECT b."accountId" FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
            WHERE b."tenantId" = $1 AND b."balance" <> CASE a."normalBalance" WHEN 'debit' THEN b."debitTotal" - b."creditTotal" ELSE b."creditTotal" - b."debitTotal" END`,
          [A()],
        ),
      ).toEqual([]);
      // INV-08: los titulares suman 10000 en cada inmueble y contrato importados.
      expect(
        await g.q(
          `SELECT "propertyId" FROM "PropertyOwner" WHERE "tenantId" = $1 GROUP BY 1 HAVING sum("shareBp") <> 10000`,
          [A()],
        ),
      ).toEqual([]);
      expect(
        await g.q(
          `SELECT "contractId" FROM "LeaseContractOwner" WHERE "tenantId" = $1 GROUP BY 1 HAVING sum("shareBp") <> 10000`,
          [A()],
        ),
      ).toEqual([]);

      // --- aplicar dos veces no duplica: el job ya hecho no reclama nada y subir el archivo otra vez es 409.
      const after = await footprint();
      const netsAfter = await netsOfJob(preview.job.id);
      expect(await work()).toMatchObject({ claimed: 0 });
      const again = await upload(planilla.sheets);
      expect(again.status, again.text).toBe(409);
      expect(again.body.code).toBe("IMPORT_DUPLICATE_FILE");
      expect(await footprint()).toEqual(after);
      expect(await netsOfJob(preview.job.id)).toEqual(netsAfter);

      // --- INV-14: ni el outbox ni el AuditLog guardan nombres ni documentos de la planilla.
      const sinks = JSON.stringify([
        await g.q(
          `SELECT "payload","idempotencyKey","lastError" FROM "OutboxJob" WHERE "tenantId" = $1`,
          [A()],
        ),
        await g.q(
          `SELECT "action","entity","entityId","before","after" FROM "AuditLog" WHERE "tenantId" = $1`,
          [A()],
        ),
      ]);
      for (const value of [...planilla.documents, ...planilla.names]) {
        expect(sinks, `${value} en el outbox o el AuditLog`).not.toContain(value);
      }
      await g.expectBUnchanged(bBefore);
    });
  }

  for (const seed of SEEDS.slice(0, 3)) {
    it(`semilla ${String(seed)} · aplicar es todo o nada: si una persona del archivo aparece antes de aplicar, el trabajo falla y no queda NADA`, async () => {
      const prng = createPrng(seed + 1);
      nextHour();
      const planilla = generate(prng, seed + 500);
      const bBefore = await g.snapshotB();
      const uploaded = await upload(planilla.sheets);
      expect(uploaded.status, uploaded.text).toBe(201);
      const preview = ImportPreviewDtoSchema.parse(uploaded.body.data);
      expect(preview.job.rowsError, JSON.stringify(preview.job.summary)).toBe(0);
      expect((await confirm(preview.job.id)).status).toBe(200);
      // Una de las personas del archivo (al azar: la primera, una del medio o la ultima) aparece ANTES de que corra el worker.
      const victim = prng.pick(planilla.documents);
      await g.h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles")
         VALUES ($1,'natural','Preexistente de la propiedad','dni',$2,'{owner}')`,
        [A(), victim],
      );
      const before = await footprint();
      g.h.clock.advance(60_000);
      await work();
      const job = await g.q<{ status: string; failureCode: string | null }>(
        `SELECT "status","failureCode" FROM "ImportJob" WHERE "id" = $1`,
        [preview.job.id],
      );
      expect(job[0]!.status).toBe("failed");
      expect(job[0]!.failureCode).not.toBeNull();
      expect(await footprint(), "la falla dejo filas del archivo").toEqual(before);
      expect(await netsOfJob(preview.job.id), "la falla dejo asientos").toEqual({});
      // Ninguna fila quedo `applied` y el reintento no cambia nada.
      expect(
        await g.q(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1 AND "status" = 'applied'`, [
          preview.job.id,
        ]),
      ).toEqual([]);
      expect(await work()).toMatchObject({ claimed: 0 });
      expect(await footprint()).toEqual(before);
      await g.expectBUnchanged(bBefore);
    });
  }
});
