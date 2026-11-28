import {
  splitInstallmentByOwners,
  type LedgerEntryInput,
  type PostTransactionInput,
} from "@smartprop/shared";
import { describe, expect, it, vi } from "vitest";
import type {
  InstallmentLineRow,
  InstallmentRow,
  InstallmentsRepository,
} from "../../db/repositories/management/installments.repository.js";
import { FakeClock } from "../../shared/clock/index.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { createInstallmentsService } from "./installments.service.js";

vi.mock("./installments.audit.js", () => ({ writeInstallmentAudit: vi.fn(async () => undefined) }));

/**
 * Asiento A del servicio con un repositorio y un libro de mentira (el SQL real lo cubren las pruebas de integracion): reparto por
 * linea, partes en cero omitidas y parte negativa al Debe de su `2.2` (descuento mayor que su parte del alquiler).
 */

const OWNER_A = "00000000-0000-4000-8000-00000000000a";
const OWNER_B = "00000000-0000-4000-8000-00000000000b";
const OWNER_C = "00000000-0000-4000-8000-00000000000c";
const CONTRACT = "00000000-0000-4000-8000-0000000000c1";
const INSTALLMENT = "00000000-0000-4000-8000-0000000000d1";

const OWNER_IDS = [OWNER_A, OWNER_B, OWNER_C];

/**
 * Busca (determinista) un alquiler y un descuento que dejan negativa la parte de un propietario con total >= 1. Con dos propietarios
 * no existe (la parte de cada uno crece con el monto); con tres, la parte del del medio puede dar negativa por el redondeo.
 */
function findNegativeCase(shares: readonly number[]) {
  const owners = shares.map((shareBp, index) => ({ personId: OWNER_IDS[index]!, shareBp }));
  for (let rent = 2; rent < 80; rent += 1) {
    for (let discount = 1; discount < rent; discount += 1) {
      const parts = splitInstallmentByOwners([{ amount: rent }, { amount: -discount }], owners);
      if (parts.some((p) => p.amount < 0n)) return { rent, discount, owners, parts };
    }
  }
  return null;
}

function setup(
  lines: readonly { kind: InstallmentLineRow["kind"]; amount: number }[],
  shares: readonly number[],
  adjustments: readonly { effectivePeriod: string; status: string }[] = [],
) {
  const posted: PostTransactionInput[] = [];
  const accounts = new Map<string, string>();
  const row: InstallmentRow = {
    id: INSTALLMENT,
    contractId: CONTRACT,
    contractNumber: 1,
    propertyId: "p",
    propertyAddress: "Calle 1",
    lesseeId: "l",
    lesseeName: "Inquilino",
    currency: "ARS",
    periodMonth: "2026-11-01",
    dueDate: "2026-11-10",
    status: "draft",
    reviewReason: null,
    totalAmount: 0,
    paidAmount: 0,
    lateFeeUnpaid: 0,
    interestFromDate: null,
    issuedAt: null,
    voidedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const lineRows: InstallmentLineRow[] = lines.map((line, index) => ({
    id: `line-${index}`,
    position: index + 1,
    kind: line.kind,
    description: "Linea",
    amount: line.amount,
    templateId: null,
    reimbursesExpenseId: null,
  }));
  const repository = {
    findTimezone: async () => "America/Argentina/Cordoba",
    findInstallment: vi.fn(async () => row),
    lockContractForGeneration: vi.fn(async () => ({ id: "contract-1" })),
    listLines: async () => lineRows,
    listAdjustmentStates: vi.fn(async () => adjustments.map((a) => ({ ...a, newAmount: null }))),
    listContractOwners: async () =>
      OWNER_IDS.slice(0, shares.length).map((personId, index) => ({
        personId,
        shareBp: shares[index]!,
      })),
    markIssued: vi.fn(async () => true),
  } as unknown as InstallmentsRepository;
  const ledger = {
    ensureAccount: async (
      _ctx: TenancyContext,
      input: { code: string; personId?: string; contractId?: string },
    ) => {
      const key = `${input.code}:${input.personId ?? input.contractId}`;
      if (!accounts.has(key)) accounts.set(key, key);
      return { accountId: key, created: false };
    },
    postTransaction: async (_ctx: TenancyContext, input: PostTransactionInput) => {
      posted.push(input);
      return { transactionId: "00000000-0000-4000-8000-0000000000f1", replayed: false };
    },
  };
  const service = createInstallmentsService({
    repository,
    ledger,
    clock: new FakeClock("2026-11-11T12:00:00Z"),
  });
  const ctx = { kind: "tenant", tenantId: "t", transaction: {} } as unknown as TenancyContext;
  return { service, ctx, posted, repository };
}

const sum = (entries: readonly LedgerEntryInput[], direction: "debit" | "credit") =>
  entries.filter((e) => e.direction === direction).reduce((total, e) => total + e.amount, 0n);

describe("asiento A al emitir (L15-03)", () => {
  it("reparte por linea, omite las partes en cero y cuadra al centavo", async () => {
    // Un propietario con 1 bp: sobre un alquiler de 3 le toca 0.
    const { service, ctx, posted, repository } = setup([{ kind: "rent", amount: 3 }], [9_999, 1]);
    await service.issue(ctx, { userId: "u", role: "owner" }, INSTALLMENT);
    const [tx] = posted;
    expect(tx).toBeDefined();
    expect(tx).toMatchObject({
      kind: "installment_issue",
      occurredOn: "2026-11-11",
      source: { type: "installment", id: INSTALLMENT },
      idempotencyKey: `installment:${INSTALLMENT}:issue`,
    });
    const entries = tx!.entries;
    expect(entries[0]).toMatchObject({
      direction: "debit",
      amount: 3n,
      accountId: `1.4:${CONTRACT}`,
    });
    expect(entries.every((e) => e.amount >= 1n)).toBe(true);
    expect(sum(entries, "debit")).toBe(sum(entries, "credit"));
    expect(repository.markIssued).toHaveBeenCalledWith(ctx, INSTALLMENT, {
      totalAmount: 3,
      issueTransactionId: "00000000-0000-4000-8000-0000000000f1",
      issuedAt: new Date("2026-11-11T12:00:00Z"),
    });
  });

  it("una parte negativa de un propietario (descuento) va al Debe de su `2.2` y el asiento sigue cuadrando", async () => {
    const found = findNegativeCase([1_500, 7_000, 1_500]);
    expect(found, "debe existir un caso con una parte negativa").not.toBeNull();
    const { rent, discount, owners, parts } = found!;
    const { service, ctx, posted } = setup(
      [
        { kind: "rent", amount: rent },
        { kind: "discount", amount: -discount },
      ],
      owners.map((o) => o.shareBp),
    );
    await service.issue(ctx, { userId: "u", role: "owner" }, INSTALLMENT);
    const entries = posted[0]!.entries;
    const negative = parts.find((p) => p.amount < 0n)!;
    const debitOnOwner = entries.find((e) => e.accountId === `2.2:${negative.personId}`);
    expect(debitOnOwner).toMatchObject({ direction: "debit", amount: -negative.amount });
    expect(sum(entries, "debit")).toBe(sum(entries, "credit"));
    expect(entries.every((e) => e.amount >= 1n)).toBe(true);
    // El total que se debita al inquilino es el de la cuota.
    expect(entries[0]).toMatchObject({
      accountId: `1.4:${CONTRACT}`,
      direction: "debit",
      amount: BigInt(rent - discount),
    });
  });

  it("rechaza (422) una cuota con total 0 y una sin lineas, sin llegar al libro", async () => {
    const zero = setup(
      [
        { kind: "rent", amount: 10 },
        { kind: "discount", amount: -10 },
      ],
      [10_000],
    );
    await expect(
      zero.service.issue(zero.ctx, { userId: "u", role: "owner" }, INSTALLMENT),
    ).rejects.toMatchObject({
      statusCode: 422,
    });
    const empty = setup([], [10_000]);
    await expect(
      empty.service.issue(empty.ctx, { userId: "u", role: "owner" }, INSTALLMENT),
    ).rejects.toMatchObject({
      statusCode: 422,
    });
    expect(zero.posted).toEqual([]);
    expect(empty.posted).toEqual([]);
  });
});

describe("emision manual con un ajuste abierto (L15-08, O-34)", () => {
  const actor = { userId: "u", role: "owner" } as const;
  const lines = [{ kind: "rent", amount: 5_000_000 }] as const;

  it.each([
    ["pending_index", "2026-11-01"],
    ["proposed", "2026-11-01"],
    ["pending_index", "2026-08-01"],
    ["proposed", "2026-05-01"],
  ])(
    "409 ADJUSTMENT_ORDER con un ajuste %s del periodo %s; no llega al libro",
    async (status, period) => {
      const { service, ctx, posted, repository } = setup(
        [...lines],
        [10_000],
        [{ effectivePeriod: period, status }],
      );
      await expect(service.issue(ctx, actor, INSTALLMENT)).rejects.toMatchObject({
        statusCode: 409,
        code: "ADJUSTMENT_ORDER",
      });
      expect(posted).toEqual([]);
      expect(repository.markIssued).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["applied", "2026-11-01"],
    ["skipped", "2026-08-01"],
    ["reverted", "2026-11-01"],
    ["proposed", "2026-12-01"],
    ["pending_index", "2027-02-01"],
  ])("un ajuste %s del periodo %s no bloquea la emision de 2026-11", async (status, period) => {
    const { service, ctx, posted } = setup(
      [...lines],
      [10_000],
      [{ effectivePeriod: period, status }],
    );
    await service.issue(ctx, actor, INSTALLMENT);
    expect(posted).toHaveLength(1);
  });
});

describe("orden de bloqueo al emitir (H2, O-40)", () => {
  it("bloquea el contrato ANTES de bloquear la cuota y de leer los ajustes (contrato, cuota, ajustes)", async () => {
    const { service, ctx, repository } = setup([{ kind: "rent", amount: 3_000_000 }], [10_000]);
    await service.issue(ctx, { userId: "u", role: "owner" }, INSTALLMENT);
    const lock = vi.mocked(repository.lockContractForGeneration);
    const find = vi.mocked(repository.findInstallment);
    const adjustments = vi.mocked(repository.listAdjustmentStates);
    expect(lock).toHaveBeenCalledTimes(1);
    const lockedAt = lock.mock.invocationCallOrder[0]!;
    // La cuota se lee primero sin bloquear (para conocer el contrato) y bloqueada, siempre despues del contrato.
    expect(find.mock.calls.slice(0, 2).map((call) => call[2])).toEqual([
      { lock: false },
      { lock: true },
    ]);
    expect(find.mock.invocationCallOrder[0]!).toBeLessThan(lockedAt);
    expect(find.mock.invocationCallOrder[1]!).toBeGreaterThan(lockedAt);
    expect(adjustments.mock.invocationCallOrder[0]!).toBeGreaterThan(
      find.mock.invocationCallOrder[1]!,
    );
  });
});
