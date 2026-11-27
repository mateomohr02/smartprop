import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LedgerEntryModel } from "../../src/db/models/ledger-entry.model.js";
import { PartialInstanceError } from "../../src/db/models/bulk-update.js";
import { ContractLineTemplateModel } from "../../src/db/models/contract-line-template.model.js";
import { DocumentModel } from "../../src/db/models/document.model.js";
import { LeaseContractModel } from "../../src/db/models/lease-contract.model.js";
import { requireContext, withTenantContext } from "../../src/shared/tenancy/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { seedDraftContract } from "../../test-utils/management-fixtures.js";

/**
 * `Model.update` estatico sobre los modelos de gestion con columnas `bigint` y un getter propio (GM2, hallazgo de GM2-09). Sequelize
 * arma una instancia PARCIAL con los valores del `SET`: la columna que no se toca no tiene valor crudo y el getter antes lanzaba
 * `TypeError: Cannot convert undefined to a BigInt`. Postgres real con RLS (rol `app`) y el guard del ORM activo.
 */
describe("gestion · Model.update estatico con getters bigint (instancias parciales)", () => {
  let h: AuthHarness;
  let tenantId: string;
  let contractId: string;
  let lineId: string;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    tenantId = h.seed.a.id;
    contractId = await seedDraftContract(h.migrator, tenantId);
    lineId = (
      await h.migrator.query<{ id: string }>(
        `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod")
         VALUES ($1,$2,'expenses','Expensas',null,'2026-01-01') RETURNING "id"`,
        [tenantId, contractId],
      )
    ).rows[0]!.id;
  });

  const tx = () => requireContext().transaction;

  it("LeaseContract: actualiza columnas que no son dinero, y dinero, sin tocar el resto; el bigint vuelve como bigint", async () => {
    const result = await withTenantContext(h.sequelize, tenantId, async () => {
      const [dueDay] = await LeaseContractModel.update(
        { dueDay: 12 },
        { where: { id: contractId, tenantId }, transaction: tx() },
      );
      const [money] = await LeaseContractModel.update(
        { baseRentAmount: 25_000_000n },
        { where: { id: contractId, tenantId }, transaction: tx() },
      );
      const row = await LeaseContractModel.findOne({
        where: { id: contractId, tenantId },
        transaction: tx(),
      });
      return { dueDay, money, row };
    });
    expect(result.dueDay).toBe(1);
    expect(result.money).toBe(1);
    expect(result.row?.dueDay).toBe(12);
    expect(result.row?.baseRentAmount).toBe(25_000_000n);
    expect(typeof result.row?.currentRentAmount).toBe("bigint");
  });

  it("H7 · LeaseContract: una lectura parcial (sin la columna cargada) LANZA en cada monto; con la columna, no", () => {
    const partial = LeaseContractModel.build({ dueDay: 3 } as never);
    for (const column of ["baseRentAmount", "currentRentAmount"] as const) {
      expect(() => partial[column], column).toThrow(PartialInstanceError);
    }
    expect(partial.dueDay).toBe(3);
    const full = LeaseContractModel.build({ baseRentAmount: 5n } as never);
    expect(full.baseRentAmount).toBe(5n);
  });

  it("H7 · LedgerEntry: el monto de una instancia parcial lanza", () => {
    expect(() => LedgerEntryModel.build({ currency: "ARS" } as never).amount).toThrow(
      PartialInstanceError,
    );
  });

  it("H7 · una lectura parcial de un registro real (`attributes` acotados) lanza al leer el monto, no devuelve undefined ni NaN", async () => {
    const row = await withTenantContext(h.sequelize, tenantId, () =>
      LeaseContractModel.findOne({
        where: { id: contractId, tenantId },
        attributes: ["id", "dueDay"],
        transaction: tx(),
      }),
    );
    expect(row?.dueDay).toBeTypeOf("number");
    expect(() => row?.baseRentAmount).toThrow(PartialInstanceError);
    const line = await withTenantContext(h.sequelize, tenantId, () =>
      ContractLineTemplateModel.findOne({
        where: { id: lineId, tenantId },
        attributes: ["id", "description"],
        transaction: tx(),
      }),
    );
    expect(() => line?.amount).toThrow(PartialInstanceError);
  });

  it("ContractLineTemplate: update estatico con y sin el monto; null sigue siendo null", async () => {
    const row = await withTenantContext(h.sequelize, tenantId, async () => {
      await ContractLineTemplateModel.update(
        { description: "Expensas ordinarias" },
        { where: { id: lineId, tenantId }, transaction: tx() },
      );
      await ContractLineTemplateModel.update(
        { amount: 1_500_000n },
        { where: { id: lineId, tenantId }, transaction: tx() },
      );
      const withAmount = await ContractLineTemplateModel.findOne({
        where: { id: lineId, tenantId },
        transaction: tx(),
      });
      await ContractLineTemplateModel.update(
        { amount: null },
        { where: { id: lineId, tenantId }, transaction: tx() },
      );
      const cleared = await ContractLineTemplateModel.findOne({
        where: { id: lineId, tenantId },
        transaction: tx(),
      });
      return { withAmount, cleared };
    });
    expect(row.withAmount?.description).toBe("Expensas ordinarias");
    expect(row.withAmount?.amount).toBe(1_500_000n);
    expect(row.cleared?.amount).toBeNull();
    // Sin la columna cargada, leerla lanza; un `null` de la base sigue siendo `null`.
    expect(() => ContractLineTemplateModel.build({ description: "x" } as never).amount).toThrow(
      PartialInstanceError,
    );
    expect(ContractLineTemplateModel.build({ amount: null } as never).amount).toBeNull();
  });

  it("Document: update estatico (el borrado logico) no lanza ni deja NaN en el tamaño", async () => {
    const { rows } = await h.migrator.query<{ id: string }>(
      `SELECT "id" FROM "Document" WHERE "tenantId" = $1 LIMIT 1`,
      [tenantId],
    );
    const id = rows[0]!.id;
    const row = await withTenantContext(h.sequelize, tenantId, async () => {
      await DocumentModel.update(
        { status: "deleted", deletedAt: new Date("2026-11-11T12:00:00Z") },
        { where: { id, tenantId }, transaction: tx() },
      );
      return DocumentModel.findOne({ where: { id, tenantId }, transaction: tx() });
    });
    expect(row?.status).toBe("deleted");
    expect(Number.isNaN(row?.sizeBytes)).toBe(false);
    expect(() => DocumentModel.build({ status: "deleted" } as never).sizeBytes).toThrow(
      PartialInstanceError,
    );
  });
});
