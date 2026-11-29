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

/** Lo que acredito a cada propietario el asiento A de una cuota (Haber `2.2`, linea por linea con `splitInstallmentByOwners`). */
export function creditedByOwner(
  lineAmounts: readonly bigint[],
  owners: readonly PaymentOwnerInput[],
): Map<string, bigint> {
  return new Map(
    splitInstallmentByOwners(
      lineAmounts.map((amount) => ({ amount })),
      owners,
    ).map((c) => [c.personId, c.amount]),
  );
}

/** Ids de los propietarios en el orden del reparto por prefijos (el de `splitByShares`: por `personId`). */
function ownerOrder(owners: readonly PaymentOwnerInput[]): string[] {
  return splitByShares(
    0n,
    owners.map((o) => ({ id: o.personId, shareBp: o.shareBp })),
  ).map((p) => p.id);
}

/**
 * Objetivo por propietario cuando la cuota lleva `capital` cobrado: el reparto de lo acreditado por el asiento A, por prefijos
 * (mismo redondeo y desempate que `splitByShares`: el i-esimo recibe `floor(c x P_i / T) - floor(c x P_(i-1) / T)`, con `P_i` lo
 * acreditado acumulado y `T` el total). Con `capital = T` es exactamente lo acreditado; suma siempre `capital`. `null` si lo
 * acreditado no sirve de base (algun propietario en negativo o total 0): el reparto vuelve al de `splitByShares` del cobro.
 */
function targetAt(
  capital: bigint,
  credited: ReadonlyMap<string, bigint>,
  order: readonly string[],
): Map<string, bigint> | null {
  let total = 0n;
  for (const id of order) {
    const amount = credited.get(id) ?? 0n;
    if (amount < 0n) return null;
    total += amount;
  }
  if (total <= 0n || capital < 0n || capital > total) return null;
  const target = new Map<string, bigint>();
  let prefix = 0n;
  let previous = 0n;
  for (const id of order) {
    prefix += credited.get(id) ?? 0n;
    const upTo = (capital * prefix) / total;
    target.set(id, upTo - previous);
    previous = upTo;
  }
  return target;
}

export interface InstallmentOwnerState {
  readonly installmentId: string;
  /** Lo que acredito el asiento A de la cuota, por propietario. */
  readonly credited: ReadonlyMap<string, bigint>;
  /** Lo que ya se les repartio de esta cuota (brutos vigentes guardados), por propietario. */
  readonly paid: ReadonlyMap<string, bigint>;
  /** Capital ya cobrado de la cuota por cobros vigentes (antes de este cobro). */
  readonly capitalBefore: bigint;
}

const byAmountDesc =
  (amounts: ReadonlyMap<string, bigint>) =>
  (a: string, b: string): number => {
    const left = amounts.get(a) ?? 0n;
    const right = amounts.get(b) ?? 0n;
    if (left !== right) return left > right ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };

/**
 * D48 O-43. Bruto por propietario de `capital` cobrado de una cuota, repartido por **acumulado**:
 *  1. objetivo = reparto de lo acreditado proporcional al capital acumulado DESPUES del cobro (`targetAt`);
 *  2. bruto del propietario = objetivo - lo ya repartido (guardado), recortado a `[0, acreditado - ya repartido]`;
 *  3. la suma se lleva a `capital` exacto: lo que sobra se descuenta de quien mas recibe y lo que falta se suma a quien mas
 *     le queda por recibir (orden estable por `personId`).
 * Garantias (con `sum(paid) = capitalBefore` y `paid <= credited`, que el propio algoritmo preserva): cada bruto es >= 0; lo
 * repartido nunca supera lo acreditado; y cuando `capitalBefore + capital = T` el recorte deja `bruto = credited - paid` para todos,
 * suma exactamente `capital` y el cierre es exacto (sin residuos) en cualquier historia de cobros parciales, reversas y re-cobros.
 */
export function planInstallmentGross(
  owners: readonly PaymentOwnerInput[],
  state: InstallmentOwnerState,
  capital: bigint,
): Map<string, bigint> {
  const order = ownerOrder(owners);
  const target = targetAt(state.capitalBefore + capital, state.credited, order);
  if (target === null) {
    const plain = new Map<string, bigint>();
    addSplit(plain, capital, owners);
    return plain;
  }
  const spare = new Map<string, bigint>();
  const gross = new Map<string, bigint>();
  let sum = 0n;
  for (const id of order) {
    const paid = state.paid.get(id) ?? 0n;
    const left = (state.credited.get(id) ?? 0n) - paid;
    const room = left > 0n ? left : 0n;
    const wanted = (target.get(id) ?? 0n) - paid;
    const value = wanted < 0n ? 0n : wanted > room ? room : wanted;
    spare.set(id, room - value);
    gross.set(id, value);
    sum += value;
  }
  let diff = capital - sum;
  if (diff > 0n) {
    const ranked = [...order].sort(byAmountDesc(spare));
    for (const id of ranked) {
      if (diff === 0n) break;
      const room = spare.get(id) ?? 0n;
      const give = room < diff ? room : diff;
      if (give > 0n) {
        gross.set(id, (gross.get(id) ?? 0n) + give);
        diff -= give;
      }
    }
    // Solo con datos fuera del invariante (lo repartido ya supera lo acreditado): el sobrante va a quien mas le queda.
    const first = ranked[0];
    if (diff > 0n && first !== undefined) gross.set(first, (gross.get(first) ?? 0n) + diff);
  } else if (diff < 0n) {
    for (const id of [...order].sort(byAmountDesc(gross))) {
      if (diff === 0n) break;
      const have = gross.get(id) ?? 0n;
      const take = have < -diff ? have : -diff;
      if (take > 0n) {
        gross.set(id, have - take);
        diff += take;
      }
    }
  }
  return gross;
}

/** Un cobro vigente del contrato, en el orden en que se registraron (numero de recibo). */
export interface HistoryPayment {
  readonly paymentId: string;
  /** Bruto por propietario GUARDADO del cobro (`PaymentOwnerShare` vigente, kind `collection`). */
  readonly gross: ReadonlyMap<string, bigint>;
  /** Capital imputado a lineas, por cuota. */
  readonly installments: readonly {
    installmentId: string;
    periodMonth: string;
    capital: bigint;
  }[];
}

/**
 * Lo repartido por propietario de cada cuota segun los cobros vigentes. `PaymentOwnerShare` guarda el bruto por cobro y propietario,
 * no por cuota: un cobro de una sola cuota aporta lo guardado; uno de varias (la mas vieja primero: solo la ultima queda parcial)
 * reparte las anteriores con `planInstallmentGross` contra el estado ya reconstruido y la ultima lleva lo que falta para igualar lo
 * guardado. Asi la suma por propietario de todas las cuotas es siempre lo guardado, y el cierre de una cuota es exacto salvo que un
 * cobro de varias cuotas haya quedado desfasado por la reversa de un cobro anterior de una cuota que compartian (ver el reporte).
 */
export function reconstructInstallmentPaid(
  owners: readonly PaymentOwnerInput[],
  credits: ReadonlyMap<string, ReadonlyMap<string, bigint>>,
  history: readonly HistoryPayment[],
): Map<string, { capital: bigint; paid: Map<string, bigint> }> {
  const states = new Map<string, { capital: bigint; paid: Map<string, bigint> }>();
  const stateOf = (id: string): { capital: bigint; paid: Map<string, bigint> } => {
    let state = states.get(id);
    if (!state) {
      state = { capital: 0n, paid: zeros(owners) };
      states.set(id, state);
    }
    return state;
  };
  for (const payment of history) {
    const touched = [...payment.installments].sort((a, b) =>
      a.periodMonth !== b.periodMonth
        ? a.periodMonth < b.periodMonth
          ? -1
          : 1
        : a.installmentId < b.installmentId
          ? -1
          : 1,
    );
    const remainder = new Map(owners.map((o) => [o.personId, payment.gross.get(o.personId) ?? 0n]));
    for (const [index, item] of touched.entries()) {
      const state = stateOf(item.installmentId);
      const credited = credits.get(item.installmentId);
      let part: Map<string, bigint>;
      if (index === touched.length - 1) {
        part = remainder;
      } else if (credited) {
        part = planInstallmentGross(
          owners,
          {
            installmentId: item.installmentId,
            credited,
            paid: state.paid,
            capitalBefore: state.capital,
          },
          item.capital,
        );
        for (const [id, amount] of part) remainder.set(id, (remainder.get(id) ?? 0n) - amount);
      } else {
        part = zeros(owners);
      }
      for (const [id, amount] of part) state.paid.set(id, (state.paid.get(id) ?? 0n) + amount);
      state.capital += item.capital;
    }
  }
  return states;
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
  /**
   * Estado por propietario de las cuotas que toca este cobro (O-43). Una cuota que no figura aca reparte cada imputacion con
   * `splitByShares`, como `computeOwnerShares`.
   */
  readonly installments?: readonly InstallmentOwnerState[];
}

export interface PaymentSharesPlan {
  /** Ordenados por `personId`. `netAmount = grossAmount + lateFeeAmount - feeAmount`. */
  readonly owners: readonly OwnerShareResult[];
  readonly agencyLateFeeAmount: bigint;
}

/**
 * Reparto de un cobro entre propietarios: `computeOwnerShares` de `packages/shared` con la base y los honorarios acumulados de los
 * cobros vigentes del contrato; el bruto de lo imputado a cada cuota se reemplaza por el reparto por acumulado de O-43
 * (`planInstallmentGross`).
 *
 * Los honorarios ya retenidos se acotan a lo que corresponde a la base acumulada: despues de revertir un cobro del medio de la
 * cadena, el redondeo puede dejar mas retenido que `redondeo(base x bp)` por uno o dos centavos y `computeFee` lanzaria; en ese
 * caso este cobro retiene 0 (no hay devolucion de honorarios). Los honorarios salen de la base por linea, no del bruto.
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

  // Bruto por cuota: las cuotas con estado usan el reparto por acumulado; el resto, `splitByShares` por imputacion.
  const states = new Map((input.installments ?? []).map((s) => [s.installmentId, s]));
  const capitalByInstallment = new Map<string, bigint>();
  const gross = zeros(input.owners);
  for (const a of input.allocations) {
    if (a.kind !== "line") continue;
    if (states.has(a.installmentId)) {
      capitalByInstallment.set(
        a.installmentId,
        (capitalByInstallment.get(a.installmentId) ?? 0n) + a.amount,
      );
    } else {
      addSplit(gross, a.amount, input.owners);
    }
  }
  const perInstallment = new Map<string, Map<string, bigint>>();
  for (const [installmentId, capital] of capitalByInstallment) {
    const state = states.get(installmentId) as InstallmentOwnerState;
    perInstallment.set(installmentId, planInstallmentGross(input.owners, state, capital));
  }

  // Un honorario (calculado sobre la base por linea) puede superar el bruto que el reparto por acumulado le dio a un propietario en
  // este cobro (centavos que se movieron a otro): se le pasan centavos de quien le sobra, dentro de una cuota donde todavia le
  // queda por recibir. Una cuota que este cobro cancela no tiene lugar (todos estan en su tope), asi el cierre sigue exacto.
  const lateOf = new Map(base.owners.map((o) => [o.personId, o.lateFeeAmount]));
  const feeOf = new Map(base.owners.map((o) => [o.personId, o.feeAmount]));
  const order = ownerOrder(input.owners);
  const totalOf = (id: string): bigint => {
    let sum = gross.get(id) ?? 0n;
    for (const part of perInstallment.values()) sum += part.get(id) ?? 0n;
    return sum;
  };
  const netOf = (id: string): bigint =>
    totalOf(id) + (lateOf.get(id) ?? 0n) - (feeOf.get(id) ?? 0n);
  for (const id of order) {
    for (const [installmentId, part] of perInstallment) {
      const state = states.get(installmentId) as InstallmentOwnerState;
      let room = (state.credited.get(id) ?? 0n) - (state.paid.get(id) ?? 0n) - (part.get(id) ?? 0n);
      let need = -netOf(id);
      for (const donor of order) {
        if (need <= 0n || room <= 0n) break;
        if (donor === id) continue;
        const move = [need, room, part.get(donor) ?? 0n, netOf(donor)].reduce((a, b) =>
          a < b ? a : b,
        );
        if (move <= 0n) continue;
        part.set(donor, (part.get(donor) ?? 0n) - move);
        part.set(id, (part.get(id) ?? 0n) + move);
        need -= move;
        room -= move;
      }
    }
  }
  for (const part of perInstallment.values()) {
    for (const [id, amount] of part) gross.set(id, (gross.get(id) ?? 0n) + amount);
  }

  return {
    owners: base.owners.map((owner) => {
      const grossAmount = gross.get(owner.personId) ?? 0n;
      return {
        ...owner,
        grossAmount,
        netAmount: grossAmount + owner.lateFeeAmount - owner.feeAmount,
      };
    }),
    agencyLateFeeAmount: base.agencyLateFeeAmount,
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
    if (owner.netAmount !== 0n) {
      // Un neto negativo (honorario mayor que lo cobrado por ese propietario en este cobro, centavos que ya no se le pueden pasar
      // desde otro) se asienta como Debe `2.1`: el libro balancea y el propietario lo compensa con su proximo cobro.
      lines.push({
        account: { code: "2.1", personId: owner.personId },
        direction: owner.netAmount > 0n ? "credit" : "debit",
        amount: owner.netAmount > 0n ? owner.netAmount : -owner.netAmount,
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
