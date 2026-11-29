import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCsv } from "../integration/management-reports-fixtures.js";
import { parsePayment, pay } from "./payments-golden-kit.js";
import {
  MGMT,
  client,
  createCashAccount,
  createPerson,
  createTwoOwnerLease,
  parseExpense,
  parseSettlement,
  startSettlementsWorld,
  type Client,
  type Person,
  type SettlementsWorld,
} from "./settlements-golden-kit.js";

/**
 * SEC-32 / T23 DE PUNTA A PUNTA (FUN-31): nombres de personas y de cajas con `=`, `+`, `-`, `@`, comas y comillas pasan por la API real
 * (propietarios, inquilino, proveedor, caja), recorren un flujo completo (cuota, cobro, mora, gasto pagado, liquidacion emitida y
 * pagada) y salen en los TRES CSV (libro diario, morosidad y contratos vigentes) neutralizados: una comilla simple delante y los campos
 * con comas o comillas entrecomillados. Una celda que empieza con un disparador de formula solo puede ser un numero del sistema.
 * El tab y el retorno de carro iniciales NUNCA llegan al CSV por la API: el nombre se recorta (`trim`) o se rechaza (caracteres de
 * control); el escritor del CSV los neutraliza igual (`packages/shared`, unitaria) y aca se verifica que la API los frena antes.
 * Tambien: la exportacion del libro deja `AuditLog` con el rango y la cantidad de filas, sin nombres, y el tope es de 5 por hora.
 */
const EVIL = {
  owner1: '=HYPERLINK("http://evil.example/x","clic aca")',
  owner2: "+cmd|' /C calc'!A0",
  lessee: "-2+3+cmd|'/C calc'!A0",
  supplier: "@SUM(1+1)*cmd|'/C calc'!A0",
  cash: '=1+1,Caja "central"',
} as const;

const TRIGGER = /^[=+\-@\t\r]/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** Toda celda que empieza con un disparador de formula es un numero del sistema (el resto debe llevar la comilla). */
function formulaCells(rows: string[][]): string[] {
  return rows.flat().filter((cell) => TRIGGER.test(cell) && !NUMBER.test(cell));
}

describe("SEC-32 · CSV con inyeccion de formulas, de punta a punta por la API", () => {
  let sw: SettlementsWorld;
  let c: Client;
  let bBefore: Awaited<ReturnType<SettlementsWorld["g"]["snapshotB"]>>;
  let owner1: Person;
  let owner2: Person;
  let supplier: Person;
  let tercerosId: string;
  const csv: { ledger: string; delinquency: string; active: string } = {
    ledger: "",
    delinquency: "",
    active: "",
  };

  beforeAll(async () => {
    sw = await startSettlementsWorld();
    const { g } = sw;
    c = client(sw);
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-09-02T15:00:00Z");

    // Los nombres peligrosos entran por la API real y se guardan tal cual (con `trim`, sin caracteres de control).
    const created = async (name: string, roles: string[]): Promise<Person> => {
      const person = await createPerson(c, name, roles);
      const stored = await g.q<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
        person.id,
      ]);
      expect(stored[0]!.name, `la API guardo «${name}» tal cual`).toBe(name);
      return person;
    };
    // El primero va con el id menor (reparto y orden del documento), como en CO-04.
    owner2 = await created(EVIL.owner2, ["owner"]);
    for (let attempt = 0; attempt < 40; attempt += 1) {
      owner1 = await created(EVIL.owner1, ["owner"]);
      if (owner1.id < owner2.id) break;
    }
    supplier = await created(EVIL.supplier, ["supplier"]);
    tercerosId = await createCashAccount(c, { name: EVIL.cash, custody: "third_party" });
    const lease = await createTwoOwnerLease(sw, c, {
      owners: { first: owner1, second: owner2 },
      lesseeName: EVIL.lessee,
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-09-01",
        endDate: "2028-08-31",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
        adminFeeBp: 600,
      },
    });
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0, tenantErrors: 0 });

    // Cobro parcial de la cuota de septiembre; el resto queda en mora.
    g.at("2026-09-08T15:00:00Z");
    const cobro = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: tercerosId,
      method: "bank_transfer",
      amount: 30_000_000,
      receivedOn: "2026-09-08",
    });
    expect(cobro.status, cobro.text).toBe(201);
    expect(parsePayment(cobro).status).toBe("posted");

    // Gasto del proveedor, pagado en el acto.
    g.at("2026-09-12T15:00:00Z");
    const gasto = await c.post(
      "ownerA",
      `${MGMT}/expenses`,
      {
        chargedTo: "owner",
        propertyId: lease.propertyId,
        contractId: lease.contractId,
        supplierId: supplier.id,
        category: "repair",
        description: "=1+1 reparacion",
        amount: 1_000_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
        payNow: { cashAccountId: tercerosId, paidOn: "2026-09-12" },
      },
      true,
    );
    expect(gasto.status, gasto.text).toBe(201);
    expect(parseExpense(gasto).status).toBe("paid");

    // Liquidacion del primer propietario: borrador, emitida y pagada.
    g.at("2026-09-30T15:00:00Z");
    const draft = parseSettlement(
      await c.post("ownerA", `${MGMT}/settlements`, {
        ownerPersonId: owner1.id,
        currency: "ARS",
        cutoffDate: "2026-09-30",
      }),
    );
    const issued = await c.post("ownerA", `${MGMT}/settlements/${draft.id}/issue`);
    expect(issued.status, issued.text).toBe(200);
    const paid = await c.post(
      "ownerA",
      `${MGMT}/settlements/${draft.id}/pay`,
      { cashAccountId: tercerosId, paidOn: "2026-09-30", reference: "TRF 0001" },
      true,
    );
    expect(paid.status, paid.text).toBe(200);

    // El tiempo pasa: la cuota de septiembre sigue impaga en parte y sale la de octubre (mora).
    g.at("2026-10-20T15:00:00Z");
    expect(await g.generate()).toMatchObject({ contractErrors: 0, tenantErrors: 0 });

    const ledger = await c.get(
      "ownerA",
      `${MGMT}/reports/ledger.csv?from=2026-09-01&to=2026-10-20`,
    );
    expect(ledger.status, ledger.text).toBe(200);
    expect(String(ledger.headers["content-type"])).toMatch(/^text\/csv/);
    csv.ledger = ledger.text;
    const delinquency = await c.get("ownerA", `${MGMT}/reports/delinquency?format=csv`);
    expect(delinquency.status, delinquency.text).toBe(200);
    csv.delinquency = delinquency.text;
    const active = await c.get("ownerA", `${MGMT}/reports/active-contracts?format=csv`);
    expect(active.status, active.text).toBe(200);
    csv.active = active.text;
  }, 300_000);
  afterAll(async () => {
    await sw?.close();
  });

  const neutralized = (name: string): string => `'${name}`;

  it("libro diario · las cuentas llevan el nombre despues de un rotulo (nunca al inicio de la celda), con comas y comillas bien entrecomilladas, y ninguna celda de texto empieza con un disparador", () => {
    const rows = parseCsv(csv.ledger);
    expect(rows.length, "el libro tiene encabezado y asientos").toBeGreaterThan(5);
    expect(formulaCells(rows), "celdas de texto que empiezan con = + - @ tab o CR").toEqual([]);
    const labels = [...new Set(rows.map((r) => r[rows[0]!.indexOf("descripcion_cuenta")]!))];
    // Los nombres peligrosos llegan al libro tal cual, pero dentro de «<cuenta> · <nombre>»: la celda no arranca con la formula.
    for (const name of [EVIL.owner1, EVIL.owner2, EVIL.supplier, EVIL.cash]) {
      const mine = labels.filter((label) => label.endsWith(` · ${name}`));
      expect(mine.length, `el nombre «${name}» figura en una descripcion_cuenta`).toBeGreaterThan(
        0,
      );
      for (const label of mine) expect(TRIGGER.test(label), label).toBe(false);
    }
    // RFC 4180: las comillas se duplican y el campo con comas o comillas va entre comillas.
    expect(csv.ledger).toContain(
      '"Rentas devengadas no cobradas · =HYPERLINK(""http://evil.example/x"",""clic aca"")"',
    );
    expect(csv.ledger).toContain('"Banco – fondos de terceros · =1+1,Caja ""central"""');
  });

  it("morosidad · el inquilino sale neutralizado y la mora existe (la cuota de septiembre y la de octubre)", () => {
    const rows = parseCsv(csv.delinquency);
    expect(rows.length, "hay un contrato moroso").toBeGreaterThanOrEqual(2);
    const header = rows[0]!;
    const lessee = rows.slice(1).map((r) => r[header.indexOf("inquilino")]);
    expect(lessee).toContain(neutralized(EVIL.lessee));
    expect(formulaCells(rows)).toEqual([]);
  });

  it("contratos vigentes · el inquilino y los propietarios salen neutralizados", () => {
    const rows = parseCsv(csv.active);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const header = rows[0]!;
    const mine = rows
      .slice(1)
      .find((r) => r[header.indexOf("inquilino")] === neutralized(EVIL.lessee));
    expect(mine, "el contrato de prueba figura").toBeDefined();
    const owners = mine![header.indexOf("propietarios")]!;
    expect(owners).toContain(neutralized(EVIL.owner1));
    expect(owners).toContain(EVIL.owner2);
    expect(owners.startsWith("'"), "la lista de propietarios arranca con la comilla").toBe(true);
    expect(formulaCells(rows)).toEqual([]);
  });

  it("el tab y el retorno de carro iniciales nunca llegan a la API: se recortan o se rechazan (y el CSV ya los neutraliza por su cuenta)", async () => {
    const trimmed = await c.post("ownerA", `${MGMT}/people`, {
      kind: "natural",
      name: "\t=1+1",
      roles: ["owner"],
    });
    if (trimmed.status === 201) {
      const stored = await sw.g.q<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
        trimmed.body.data.id,
      ]);
      expect(
        TRIGGER.test(stored[0]!.name.replace(/^=/, "")) || stored[0]!.name.startsWith("="),
        "queda sin el tab",
      ).toBe(true);
      expect(stored[0]!.name.startsWith("\t")).toBe(false);
    } else {
      expect(trimmed.status).toBe(422);
    }
    const inner = await c.post("ownerA", `${MGMT}/people`, {
      kind: "natural",
      name: "Pepe\r=1+1",
      roles: ["owner"],
    });
    expect(inner.status, "un retorno de carro dentro del nombre se rechaza").toBe(422);
    const description = await c.post(
      "ownerA",
      `${MGMT}/expenses`,
      {
        chargedTo: "agency",
        supplierId: supplier.id,
        category: "other",
        description: "linea 1\n=1+1",
        amount: 1_000,
        currency: "ARS",
        incurredOn: "2026-10-20",
      },
      true,
    );
    expect(description.status, "un salto de linea en la descripcion se rechaza").toBe(422);
  });

  it("la exportacion del libro deja AuditLog con el rango y la cantidad de filas, sin nombres; el tope de 5 por hora es compartido por los tres CSV", async () => {
    const { g } = sw;
    const audits = await g.q<{ after: unknown }>(
      `SELECT "after" FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'management.ledger.exported'`,
      [g.h.seed.a.id],
    );
    expect(audits).toHaveLength(1);
    expect(Object.keys(audits[0]!.after as object).sort()).toEqual(["from", "rows", "to"]);
    expect(audits[0]!.after).toMatchObject({ from: "2026-09-01", to: "2026-10-20" });
    const rowsExported = parseCsv(csv.ledger).length - 1;
    expect((audits[0]!.after as { rows: number }).rows).toBe(rowsExported);
    for (const table of ["AuditLog", "OutboxJob", "ErrorLog"]) {
      const text = (
        await g.q<{ row: string }>(
          `SELECT to_jsonb(t)::text AS row FROM "${table}" t WHERE "tenantId" = $1`,
          [g.h.seed.a.id],
        )
      )
        .map((r) => r.row)
        .join("\n");
      for (const name of Object.values(EVIL)) {
        expect(text, `${table} no lleva «${name}»`).not.toContain(name);
      }
    }
    // UN solo contador por tenant y hora para el libro, la morosidad y los contratos vigentes: ya hubo tres exportaciones (una de cada).
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      statuses.push(
        (await c.get("ownerA", `${MGMT}/reports/ledger.csv?from=2026-09-01&to=2026-10-20`)).status,
      );
    }
    expect(statuses, "la quinta exportacion pasa y la sexta da 429").toEqual([200, 200, 429]);
    const limited = await c.get("ownerA", `${MGMT}/reports/delinquency?format=csv`);
    expect(limited.status, "el tope es compartido por los tres CSV").toBe(429);
    expect((limited.body as { code?: string }).code).toBe("RATE_LIMITED");
    expect(limited.text).not.toContain(EVIL.lessee);
  });

  it("el tenant B no cambio", async () => {
    await sw.g.expectBUnchanged(bBefore);
  });
});
