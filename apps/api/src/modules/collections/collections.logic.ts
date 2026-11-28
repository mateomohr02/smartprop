import {
  computeLateFee,
  computeOwnerShares,
  deriveInstallmentStatus,
  roundHalfUp,
  splitByShares,
  splitInstallmentByOwners,
  type AllocationItem,
  type FeeBase,
  type InstallmentLineKind,
  type LateFeeDestination,
  type LocalDay,
  type OwnerPreviousTotals,
  type OwnerShareResult,
  type PaymentOwnerInput,
} from "@smartprop/shared";

/**
 * Logica pura de los cobros que `packages/shared` no resuelve (D47, GM4-04): base acumulada de honorarios, cierre del reparto de una
 * cuota que se cancela (D48 O-43), plan de movimientos del asiento B + G y recomposicion del estado de una cuota al revertir un
 * cobro. Sin base de datos, sin reloj: todo `bigint` y todo determinista, asi se prueba aislado. La aritmetica de dinero sigue siendo
 * la de `packages/shared` (`computeOwnerShares`, `splitByShares`, `computeLateFee`): aca solo se ordenan sus entradas.
 */

const BP = 10_000n;

/** Suma `amount` repartido por propietario con `splitByShares` (el mismo reparto de la emision y del cobro). */
function addSplit(
  target: Map<string, bigint>,
  amount: bigint,
  owners: readonly PaymentOwnerInput[],
): void {
  for (const part of splitByShares(
    amount,
    owners.map((o) => ({ id: o.personId, shareBp: o.shareBp })),
  )) {
    target.set(part.id, (target.get(part.id) ?? 0n) + part.amount);
  }
}

function zeros(owners: readonly PaymentOwnerInput[]): Map<string, bigint> {
  return new Map(owners.map((o) => [o.personId, 0n]));
}

/**
 * Base de honorarios cobrada por propietario: cada imputacion a una linea se reparte por separado (como lo hace
 * `computeOwnerShares`) y cuenta si el contrato cobra sobre todo lo cobrado (`owner_collected`) o la linea es alquiler (`rent`).
 * Nunca entran los punitorios (no son lineas).
 */
export function ownerFeeBase(
  allocations: readonly { amount: bigint; lineKind: InstallmentLineKind }[],
  owners: readonly PaymentOwnerInput[],
  feeBase: FeeBase,
): Map<string, bigint> {
  const totals = zeros(owners);
  for (const allocation of allocations) {
    if (feeBase === "owner_collected" || allocation.lineKind === "rent") {
      addSplit(totals, allocation.amount, owners);
    }
  }
  return totals;
}

export interface CancelledInstallment {
  /** Todas las lineas de la cuota (con signo: un descuento es negativo): lo que acredito el asiento A. */
  readonly lineAmounts: readonly bigint[];
  /** Imputaciones a lineas de cobros vigentes ANTERIORES a este. */
  readonly priorAllocations: readonly bigint[];
  /** Imputaciones a lineas de ESTE cobro. */
  readonly thisAllocations: readonly bigint[];
}

/**
 * D48 O-43: el cobro que cancela una cuota cierra el reparto por propietario contra lo que acredito el asiento A (Haber `2.2` de cada
 * propietario, repartido linea por linea con `splitInstallmentByOwners`), sin residuos de uno o dos centavos. Devuelve, por
 * propietario, lo que hay que sumar (o restar) al bruto de este cobro: `acreditado en A - lo repartido por cobros anteriores - lo
 * repartido por este`. La suma de los ajustes es 0. Cada cobro parcial reparte con `splitByShares` sobre lo imputado, como siempre.
 */
export function closingAdjustments(
  owners: readonly PaymentOwnerInput[],
  cancelled: readonly CancelledInstallment[],
): Map<string, bigint> {
  const adjustments = zeros(owners);
  for (const installment of cancelled) {
    const credited = new Map(
      splitInstallmentByOwners(
        installment.lineAmounts.map((amount) => ({ amount })),
        owners,
      ).map((c) => [c.personId, c.amount]),
    );
    const paid = zeros(owners);
    for (const amount of [...installment.priorAllocations, ...installment.thisAllocations]) {
      addSplit(paid, amount, owners);
    }
    for (const owner of owners) {
      adjustments.set(
        owner.personId,
        (adjustments.get(owner.personId) ?? 0n) +
          (credited.get(owner.personId) ?? 0n) -
          (paid.get(owner.personId) ?? 0n),
      );
    }
  }
  return adjustments;
}

export interface PaymentSharesInput {
  readonly allocations: readonly AllocationItem[];
  readonly owners: readonly PaymentOwnerInput[];
  readonly lateFeeDestination: LateFeeDestination;
  readonly feeBp: number;
  readonly feeBase: FeeBase;
  /** Imputaciones a lineas de cobros vigentes anteriores del contrato (base acumulada). */
  readonly priorLineAllocations: readonly { amount: bigint; lineKind: InstallmentLineKind }[];
  /** Honorarios ya retenidos por propietario en cobros vigentes del contrato. */
  readonly feesWithheld: ReadonlyMap<string, bigint>;
  /** Cuotas que este cobro cancela, para cerrar su reparto (O-43). */
  readonly cancelled: readonly CancelledInstallment[];
}

export interface PaymentSharesPlan {
  /** Ordenados por `personId`. `netAmount = grossAmount + lateFeeAmount - feeAmount`. */
  readonly owners: readonly OwnerShareResult[];
  readonly agencyLateFeeAmount: bigint;
  /** El cierre de O-43 no se aplico porque dejaba un bruto negativo (reparto con partes minimas): ver el reporte de GM4-04. */
  readonly closingSkipped: boolean;
}

/**
 * Reparto de un cobro entre propietarios: `computeOwnerShares` de `packages/shared` con la base y los honorarios acumulados de los
 * cobros vigentes del contrato, mas el cierre de las cuotas que cancela (O-43).
 *
 * Los honorarios ya retenidos se acotan a lo que corresponde a la base acumulada: despues de revertir un cobro del medio de la
 * cadena, el redondeo puede dejar mas retenido que `redondeo(base x bp)` por uno o dos centavos y `computeFee` lanzaria; en ese
 * caso este cobro retiene 0 (no hay devolucion de honorarios).
 */
export function planPaymentShares(input: PaymentSharesInput): PaymentSharesPlan {
  const priorBase = ownerFeeBase(input.priorLineAllocations, input.owners, input.feeBase);
  const thisBase = ownerFeeBase(
    input.allocations.flatMap((a) =>
      a.kind === "line" && a.lineKind !== null ? [{ amount: a.amount, lineKind: a.lineKind }] : [],
    ),
    input.owners,
    input.feeBase,
  );
  const previous: OwnerPreviousTotals[] = input.owners.map((owner) => {
    const baseCollected = priorBase.get(owner.personId) ?? 0n;
    const cumulative = baseCollected + (thisBase.get(owner.personId) ?? 0n);
    const ceiling = roundHalfUp(cumulative * BigInt(input.feeBp), BP);
    const withheld = input.feesWithheld.get(owner.personId) ?? 0n;
    return {
      personId: owner.personId,
      baseCollected,
      feeWithheld: withheld > ceiling ? ceiling : withheld,
    };
  });
  const base = computeOwnerShares({
    allocations: input.allocations,
    owners: input.owners,
    lateFeeDestination: input.lateFeeDestination,
    feeBp: input.feeBp,
    feeBase: input.feeBase,
    previous,
  });

  const adjustments = closingAdjustments(input.owners, input.cancelled);
  const adjusted = base.owners.map((owner) => ({
    owner,
    gross: owner.grossAmount + (adjustments.get(owner.personId) ?? 0n),
  }));
  if (adjusted.some((a) => a.gross < 0n)) {
    return {
      owners: base.owners,
      agencyLateFeeAmount: base.agencyLateFeeAmount,
      closingSkipped: true,
    };
  }
  return {
    owners: adjusted.map(({ owner, gross }) => ({
      ...owner,
      grossAmount: gross,
      netAmount: gross + owner.lateFeeAmount - owner.feeAmount,
    })),
    agencyLateFeeAmount: base.agencyLateFeeAmount,
    closingSkipped: false,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Asiento B + G
// ---------------------------------------------------------------------------------------------------------------

/** Cuenta del plan que un movimiento del asiento necesita (la API la crea o la busca con `ensureAccount`). */
export type PostingAccount =
  | { code: "1.1" | "1.2" | "1.3"; cashAccountId: string }
  | { code: "1.4"; contractId: string }
  | { code: "2.1" | "2.2"; personId: string }
  | { code: "2.7" | "4.4" };

export interface PostingLine {
  readonly account: PostingAccount;
  readonly direction: "debit" | "credit";
  readonly amount: bigint;
}

export interface PaymentPostingInput {
  /** Cuenta de la caja del cobro (`1.1` o `1.2`). */
  readonly cash: Extract<PostingAccount, { cashAccountId: string }>;
  readonly contractId: string;
  readonly amount: bigint;
  readonly lateFeeAmount: bigint;
  readonly agencyLateFeeAmount: bigint;
  readonly owners: readonly {
    personId: string;
    grossAmount: bigint;
    netAmount: bigint;
    feeAmount: bigint;
  }[];
}

/**
 * Movimientos del cobro (casos de oro CO-03, CO-05, CO-06; L17): Debe caja por el monto; Debe `1.4` y Haber `4.4` por el punitorio
 * de la inmobiliaria; Haber `1.4` por el monto; y, por propietario, Debe `2.2` por su bruto, Haber `2.1` por su neto (que ya incluye
 * el punitorio del propietario: UNA partida por propietario, O-44) y, sumados, Haber `2.7` por los honorarios. Una partida en cero
 * se omite (un movimiento es >= 1). Balancea por construccion: A + L + G = A + L_agencia + (G - F + L_propietario) + F.
 */
export function buildPaymentPosting(input: PaymentPostingInput): PostingLine[] {
  const lines: PostingLine[] = [{ account: input.cash, direction: "debit", amount: input.amount }];
  const contract: PostingAccount = { code: "1.4", contractId: input.contractId };
  if (input.lateFeeAmount > 0n) {
    lines.push({ account: contract, direction: "debit", amount: input.lateFeeAmount });
  }
  if (input.agencyLateFeeAmount > 0n) {
    lines.push({
      account: { code: "4.4" },
      direction: "credit",
      amount: input.agencyLateFeeAmount,
    });
  }
  lines.push({ account: contract, direction: "credit", amount: input.amount });
  let fees = 0n;
  for (const owner of input.owners) {
    if (owner.grossAmount > 0n) {
      lines.push({
        account: { code: "2.2", personId: owner.personId },
        direction: "debit",
        amount: owner.grossAmount,
      });
    }
    if (owner.netAmount > 0n) {
      lines.push({
        account: { code: "2.1", personId: owner.personId },
        direction: "credit",
        amount: owner.netAmount,
      });
    }
    fees += owner.feeAmount;
  }
  if (fees > 0n) lines.push({ account: { code: "2.7" }, direction: "credit", amount: fees });
  return lines;
}

// ---------------------------------------------------------------------------------------------------------------
// Estado de la cuota despues de revertir un cobro
// ---------------------------------------------------------------------------------------------------------------

export interface ReplayPayment {
  readonly receivedOn: LocalDay;
  /** Capital imputado a las lineas de la cuota. */
  readonly capital: bigint;
  /** Punitorio imputado a la cuota. */
  readonly lateFee: bigint;
}

export interface ReplayedInstallment {
  readonly status: "issued" | "partial" | "paid";
  readonly paidAmount: bigint;
  readonly lateFeeUnpaid: bigint;
  readonly interestFromDate: LocalDay;
}

/**
 * Estado de una cuota a partir de los cobros vigentes que le quedan (en orden de fecha y alta): repite, cobro por cobro, lo que hace
 * `allocatePayment` al imputar (punitorio devengado desde `interestFromDate` sobre el saldo, mas lo impago anterior; lo que no se
 * pago queda en `lateFeeUnpaid`; `interestFromDate` avanza a la fecha del cobro). Con el ULTIMO cobro revertido devuelve exactamente
 * el estado previo; si se revierte uno del medio, las fechas de los siguientes no cambian y el punitorio que dejo de pagarse queda
 * impago (nunca negativo). Sin cobros vuelve a `issued` con `interestFromDate = dueDate`.
 */
export function replayInstallment(input: {
  readonly dueDate: LocalDay;
  readonly totalAmount: bigint;
  readonly lateFeeDailyBp: number;
  readonly payments: readonly ReplayPayment[];
}): ReplayedInstallment {
  let paid = 0n;
  let unpaid = 0n;
  let from: LocalDay = input.dueDate;
  for (const payment of input.payments) {
    const accrued = computeLateFee({
      capitalBalance: input.totalAmount - paid,
      dailyBp: input.lateFeeDailyBp,
      interestFromDate: from,
      asOf: payment.receivedOn,
    });
    const remaining = unpaid + accrued - payment.lateFee;
    unpaid = remaining > 0n ? remaining : 0n;
    paid += payment.capital;
    if (payment.receivedOn > from) from = payment.receivedOn;
  }
  return {
    status: deriveInstallmentStatus(paid, input.totalAmount),
    paidAmount: paid,
    lateFeeUnpaid: unpaid,
    interestFromDate: from,
  };
}
