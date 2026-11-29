import {
  settlementTotalsFromLines,
  type OwnerPendingDto,
  type SettlementDetailDto,
  type SettlementLineDto,
  type SettlementSummaryDto,
} from "@smartprop/shared";

/** Fábricas de DTOs de liquidaciones para las pruebas. Datos ficticios (nombres inventados, sin datos reales). */
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const TODAY = "2026-11-20";
export const TZ = "America/Argentina/Cordoba";

export const OWNER = { id: uuid(900), name: "Lucía Fernández" };
export const PROP_A = { id: uuid(910), address: "Av. Siempreviva 742" };
export const PROP_B = { id: uuid(911), address: "Calle Falsa 123" };
export const SETTLEMENT_ID = uuid(1);

export function line(
  n: number,
  over: Partial<SettlementLineDto> & Pick<SettlementLineDto, "kind" | "amount">,
): SettlementLineDto {
  const referenceType =
    over.kind === "expense"
      ? "expense_owner_share"
      : over.kind === "carryover"
        ? "owner_settlement"
        : "payment_owner_share";
  return {
    id: uuid(100 + n),
    position: n,
    referenceType,
    referenceId: uuid(200 + n),
    contract: { id: uuid(300), number: 4 },
    property: PROP_A,
    periodMonth: "2026-10-01",
    label: "Línea",
    ...over,
  };
}

/** Un cobro de la propiedad A (cobro, punitorio y honorario del mismo `PaymentOwnerShare`), un cobro de B, un gasto y arrastre. */
export function sampleLines(): SettlementLineDto[] {
  const shareA = uuid(201);
  const shareB = uuid(202);
  return [
    line(1, {
      kind: "collection",
      amount: 50_000_000,
      referenceId: shareA,
      label: "Cobro 10/2026 · Av. Siempreviva 742",
    }),
    line(2, {
      kind: "late_fee",
      amount: 500_000,
      referenceId: shareA,
      label: "Punitorios 10/2026 · Av. Siempreviva 742",
    }),
    line(3, {
      kind: "fee",
      amount: -2_525_000,
      referenceId: shareA,
      label: "Honorarios 10/2026 · Av. Siempreviva 742",
    }),
    line(4, {
      kind: "collection",
      amount: 30_000_000,
      referenceId: shareB,
      property: PROP_B,
      label: "Cobro 10/2026 · Calle Falsa 123",
    }),
    line(5, {
      kind: "fee",
      amount: -1_500_000,
      referenceId: shareB,
      property: PROP_B,
      label: "Honorarios 10/2026 · Calle Falsa 123",
    }),
    line(6, {
      kind: "expense",
      amount: -1_000_000,
      referenceId: uuid(203),
      periodMonth: null,
      label: "Gasto: arreglo de cerradura",
    }),
    line(7, {
      kind: "carryover",
      amount: -500_000,
      referenceId: uuid(204),
      contract: null,
      property: null,
      periodMonth: null,
      label: "Arrastre de Liquidación 3",
    }),
  ];
}

export function settlementDetail(over: Partial<SettlementDetailDto> = {}): SettlementDetailDto {
  const lines = over.lines ?? sampleLines();
  const t = settlementTotalsFromLines(
    lines.map((l) => ({ kind: l.kind, amount: BigInt(l.amount) })),
  );
  const totals = {
    grossAmount: Number(t.grossAmount),
    lateFeeAmount: Number(t.lateFeeAmount),
    feeAmount: Number(t.feeAmount),
    expenseAmount: Number(t.expenseAmount),
    carryoverAmount: Number(t.carryoverAmount),
    netAmount: Number(t.netAmount),
  };
  return {
    id: SETTLEMENT_ID,
    number: null,
    status: "draft",
    owner: OWNER,
    currency: "ARS",
    cutoffDate: "2026-11-15",
    netAmount: totals.netAmount,
    issuedOn: null,
    paidOn: null,
    emailedAt: null,
    createdAt: "2026-11-16T12:00:00.000Z",
    totals,
    lines,
    excludedItems: [],
    warnings: [],
    paidCashAccount: null,
    paymentReference: null,
    hasPdf: false,
    carriedInto: null,
    voidedAt: null,
    ...over,
  };
}

/** Emitida con el número 7: lleva PDF. */
export function issuedSettlement(over: Partial<SettlementDetailDto> = {}): SettlementDetailDto {
  return settlementDetail({
    number: 7,
    status: "issued",
    issuedOn: "2026-11-16",
    hasPdf: true,
    ...over,
  });
}

export function summary(n: number, over: Partial<SettlementSummaryDto> = {}): SettlementSummaryDto {
  return {
    id: uuid(n),
    number: n,
    status: "issued",
    owner: OWNER,
    currency: "ARS",
    cutoffDate: "2026-11-15",
    netAmount: 76_475_000,
    issuedOn: "2026-11-16",
    paidOn: null,
    emailedAt: null,
    createdAt: "2026-11-16T12:00:00.000Z",
    ...over,
  };
}

export function pendingOwner(over: Partial<OwnerPendingDto> = {}): OwnerPendingDto {
  return {
    owner: OWNER,
    currency: "ARS",
    cutoffDate: "2026-11-15",
    payments: [
      {
        id: uuid(501),
        kind: "collection",
        contract: { id: uuid(300), number: 4 },
        property: PROP_A,
        receivedOn: "2026-11-05",
        grossAmount: 50_000_000,
        lateFeeAmount: 500_000,
        feeAmount: 2_525_000,
        netAmount: 47_975_000,
        withinCutoff: true,
      },
      {
        id: uuid(502),
        kind: "collection",
        contract: { id: uuid(301), number: 5 },
        property: PROP_B,
        receivedOn: "2026-11-18",
        grossAmount: 30_000_000,
        lateFeeAmount: 0,
        feeAmount: 1_500_000,
        netAmount: 28_500_000,
        withinCutoff: false,
      },
    ],
    expenses: [
      {
        id: uuid(511),
        expenseId: uuid(512),
        description: "Arreglo de cerradura",
        incurredOn: "2026-11-07",
        property: PROP_A,
        amount: 1_000_000,
        withinCutoff: true,
      },
    ],
    carryovers: [{ settlementId: uuid(3), number: 3, amount: -500_000 }],
    estimatedNet: 46_475_000,
    payableBalance: 80_000_000,
    feesToWithdraw: 4_025_000,
    draftSettlementId: null,
    ...over,
  };
}
