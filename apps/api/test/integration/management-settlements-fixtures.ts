import { createHash, randomUUID } from "node:crypto";
import { ledgerIdempotencyKey, splitByShares, type LedgerEntryInput } from "@smartprop/shared";
import { QueryTypes } from "sequelize";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { createLedgerService } from "../../src/modules/ledger/ledger.service.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import type { SeededContract, TenantKey } from "./installments-fixtures.js";

/**
 * Siembra de las pruebas de liquidaciones (GM5-04). El modulo de gastos (otra tarea) todavia no esta en esta rama: el gasto se asienta
 * con el LIBRO REAL (asiento C de reconocimiento y, si se pide, el de pago) y se guarda con sus partes por titular como lo hara ese
 * modulo (`splitByShares`), todo con el rol `app` y bajo RLS. Solo siembra: las aserciones usan la API.
 */

export interface SeedExpenseOptions {
  tenant?: TenantKey;
  contract: SeededContract;
  amount: number;
  incurredOn: string;
  description?: string;
  currency?: "ARS" | "USD";
  /** Si se da, el gasto se paga ese dia desde esa caja de terceros (asiento de pago). */
  pay?: { cashAccountId: string; paidOn: string };
  /** Proveedor ya sembrado; por defecto se siembra uno. */
  supplierId?: string;
}

export interface SeededExpense {
  id: string;
  supplierId: string;
  shareIds: Map<string, string>;
}

export async function seedOwnerExpense(
  h: AuthHarness,
  options: SeedExpenseOptions,
): Promise<SeededExpense> {
  const tenant = options.tenant ?? "a";
  const tenantId = h.seed[tenant].id;
  const currency = options.currency ?? "ARS";
  const supplierId = options.supplierId ?? (await seedPerson(h.migrator, tenantId, ["supplier"]));
  const owners = (
    await h.migrator.query<{ personId: string; shareBp: number }>(
      `SELECT "personId", "shareBp" FROM "LeaseContractOwner" WHERE "contractId" = $1 ORDER BY "personId"`,
      [options.contract.id],
    )
  ).rows;
  const split = splitByShares(
    BigInt(options.amount),
    owners.map((o) => ({ id: o.personId, shareBp: o.shareBp })),
  );
  const ledger = createLedgerService({
    repository: createLedgerRepository(h.sequelize),
    clock: h.clock,
  });
  const expenseId = randomUUID();
  const shareIds = new Map<string, string>();

  await withTenantContext(h.sequelize, tenantId, async (ctx) => {
    const supplierAccount = await ledger.ensureAccount(ctx, {
      code: "2.4",
      currency,
      personId: supplierId,
    });
    const entries: LedgerEntryInput[] = [];
    for (const part of split) {
      const account = await ledger.ensureAccount(ctx, {
        code: "2.1",
        currency,
        personId: part.id,
      });
      entries.push({
        accountId: account.accountId,
        direction: "debit",
        amount: part.amount,
        currency,
      });
    }
    entries.push({
      accountId: supplierAccount.accountId,
      direction: "credit",
      amount: BigInt(options.amount),
      currency,
    });
    const register = await ledger.postTransaction(ctx, {
      kind: "expense_register",
      occurredOn: options.incurredOn,
      source: { type: "expense", id: expenseId },
      idempotencyKey: ledgerIdempotencyKey.expenseRegister(expenseId),
      entries,
      createdBy: h.seed[tenant].ownerId,
    });
    const description = options.description ?? "Plomero · pérdida";
    const key = `seed-${expenseId.slice(0, 18)}`;
    await h.sequelize.query(
      `INSERT INTO "Expense" ("id","tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount",
                              "currency","incurredOn","registerTransactionId","idempotencyKey","requestHash","createdBy")
       VALUES ($1,$2,'owner',$3,$4,$5,'repair',$6,$7,$8,$9,$10,$11,$12,$13)`,
      {
        bind: [
          expenseId,
          tenantId,
          options.contract.propertyId,
          options.contract.id,
          supplierId,
          description,
          options.amount,
          currency,
          options.incurredOn,
          register.transactionId,
          key,
          createHash("sha256").update(key).digest("hex"),
          h.seed[tenant].ownerId,
        ],
        transaction: ctx.transaction,
        type: QueryTypes.RAW,
      },
    );
    for (const part of split) {
      const id = randomUUID();
      shareIds.set(part.id, id);
      await h.sequelize.query(
        `INSERT INTO "ExpenseOwnerShare" ("id","tenantId","expenseId","ownerPersonId","amount") VALUES ($1,$2,$3,$4,$5)`,
        {
          bind: [id, tenantId, expenseId, part.id, part.amount.toString()],
          transaction: ctx.transaction,
          type: QueryTypes.RAW,
        },
      );
    }
    if (options.pay) {
      const cashAccount = await ledger.ensureAccount(ctx, {
        code: "1.2",
        currency,
        cashAccountId: options.pay.cashAccountId,
      });
      const pay = await ledger.postTransaction(ctx, {
        kind: "expense_payment",
        occurredOn: options.pay.paidOn,
        source: { type: "expense", id: expenseId },
        idempotencyKey: ledgerIdempotencyKey.expensePay(expenseId),
        entries: [
          {
            accountId: supplierAccount.accountId,
            direction: "debit",
            amount: BigInt(options.amount),
            currency,
          },
          {
            accountId: cashAccount.accountId,
            direction: "credit",
            amount: BigInt(options.amount),
            currency,
          },
        ],
        createdBy: h.seed[tenant].ownerId,
      });
      await h.sequelize.query(
        `UPDATE "Expense" SET "status" = 'paid', "paidOn" = $3, "paidCashAccountId" = $4, "payTransactionId" = $5
          WHERE "tenantId" = $1 AND "id" = $2`,
        {
          bind: [
            tenantId,
            expenseId,
            options.pay.paidOn,
            options.pay.cashAccountId,
            pay.transactionId,
          ],
          transaction: ctx.transaction,
          type: QueryTypes.RAW,
        },
      );
    }
  });
  return { id: expenseId, supplierId, shareIds };
}
