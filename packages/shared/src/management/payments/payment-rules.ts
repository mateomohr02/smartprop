import type { ErrorCode } from "../../enums/error-code.enum.js";
import type { InstallmentLineKind } from "../../enums/management/installment.enums.js";
import type { ManagementCurrency } from "../../enums/management/ledger-currency.enum.js";
import type {
  CashAccountKind,
  CashCustody,
} from "../../enums/management/ledger-cash-account.enum.js";
import type { FeeBase, LateFeeDestination } from "../../enums/management/lease.enums.js";
import type { InstallmentStatus } from "../../enums/management/installment.enums.js";
import type { PaymentAllocationKind, PaymentMethod } from "../../enums/management/payment.enums.js";
import { localDaysBetween, type LocalDay } from "../common/local-day.js";
import { deriveInstallmentStatus } from "../installments/installment-rules.js";
import { ADMIN_FEE_BP_MAX, LATE_FEE_DAILY_BP_MAX } from "../leases/lease-rules.js";
import { classifyOccurredOn } from "../ledger/occurred-on.js";
import { MAX_MANAGEMENT_AMOUNT_BIGINT } from "../money/amount.js";
import { roundHalfUp } from "../money/rounding.js";
import { splitByShares, type ShareInput } from "../money/split.js";

/**
 * Cálculos de las cobranzas (I7, L17, modelo-datos §8.3.6, casos de oro CO-03, CO-05 y CO-06). **Funciones
 * puras y determinísticas**: operan sobre `bigint` (centavos), reciben «hoy» y la fecha del cobro como
 * argumentos (nunca leen el reloj) y no tocan la base. La API (servicio de cobros), el panel (vista previa de
 * la imputación) y las pruebas de los casos de oro usan **estas mismas funciones**: no hay otra aritmética de
 * dinero. Nunca `float`.
 *
 * Supuestos que fijan (D47.6 y D48; a validar por el contador):
 * - imputación a las cuotas **más viejas primero**; en cada una, el punitorio primero y después las líneas por
 *   `position` (alquiler, expensas, servicios, cargos; O-9);
 * - punitorios simples sobre el **saldo de capital**: `redondeo(saldo × tasa diaria en bp × días / 10.000)`, con
 *   `días` = fecha de cobro − `interestFromDate`; se reconocen **al cobrarlos** (O-9);
 * - un cobro mayor que la deuda se rechaza (O-3) y uno en otra moneda también (O-4);
 * - honorarios por propietario, **acumulados** (los pagos parciales suman lo mismo que un pago total);
 * - todas las líneas se acreditan al propietario (O-5) y los punitorios nunca son base de honorarios.
 */

/** Divisor de los basis points: 10.000 = 100 %. */
const BP = 10_000n;

/**
 * Error de una regla de negocio de las cobranzas. `code` es un código de error de la API ya registrado
 * (`PAYMENT_EXCEEDS_DEBT`, `NOTHING_TO_ALLOCATE`, `BACKDATE_NOT_ALLOWED`, `CURRENCY_MISMATCH`): la API lo traduce
 * a su respuesta (422 o 409). Los errores de programación (un monto negativo, una fecha inexistente) lanzan
 * `RangeError`, no este.
 */
export type PaymentRuleErrorCode = Extract<
  ErrorCode,
  "PAYMENT_EXCEEDS_DEBT" | "NOTHING_TO_ALLOCATE" | "BACKDATE_NOT_ALLOWED" | "CURRENCY_MISMATCH"
>;

export class PaymentRuleError extends Error {
  readonly code: PaymentRuleErrorCode;
  constructor(code: PaymentRuleErrorCode, message: string) {
    super(message);
    this.name = "PaymentRuleError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Punitorios y honorarios
// ---------------------------------------------------------------------------------------------------------------

export interface ComputeLateFeeInput {
  /** Saldo de capital impago de la cuota (todas las líneas pendientes), en centavos. ≥ 0. */
  readonly capitalBalance: bigint;
  /** Tasa diaria del contrato en basis points (`LeaseContract.lateFeeDailyBp`, 0 a 100). */
  readonly dailyBp: number;
  /** Desde qué día corren los punitorios del saldo: el vencimiento o el último cobro de la cuota. */
  readonly interestFromDate: LocalDay;
  /** Fecha del cobro (o de la consulta de deuda): día local del tenant. */
  readonly asOf: LocalDay;
}

/**
 * Punitorio devengado (caso de oro CO-03): `redondeo(saldo × tasa diaria en bp × días / 10.000)`, mitad hacia
 * arriba, simple (no capitaliza), con `días = asOf − interestFromDate`. Devuelve `0n` si no hay saldo, la tasa es
 * 0 o `asOf` no es posterior a `interestFromDate` (un cobro antes del vencimiento no devenga). **No** suma los
 * punitorios ya devengados e impagos (`Installment.lateFeeUnpaid`): eso lo hace `computeInstallmentDebt`.
 *
 * Ejemplo (CO-03): `50.000.000 × 10 bp × 10 días / 10.000 = 500.000`.
 */
export function computeLateFee(input: ComputeLateFeeInput): bigint {
  if (typeof input.capitalBalance !== "bigint") {
    throw new TypeError("El saldo de capital debe ser un bigint");
  }
  if (input.capitalBalance < 0n) throw new RangeError("El saldo de capital no puede ser negativo");
  if (input.capitalBalance > MAX_MANAGEMENT_AMOUNT_BIGINT) {
    throw new RangeError("El saldo de capital es demasiado alto");
  }
  if (
    !Number.isInteger(input.dailyBp) ||
    input.dailyBp < 0 ||
    input.dailyBp > LATE_FEE_DAILY_BP_MAX
  ) {
    throw new RangeError("La tasa punitoria diaria no es válida");
  }
  const days = localDaysBetween(input.interestFromDate, input.asOf);
  if (days <= 0 || input.dailyBp === 0 || input.capitalBalance === 0n) return 0n;
  return roundHalfUp(input.capitalBalance * BigInt(input.dailyBp) * BigInt(days), BP);
}

export interface ComputeFeeInput {
  /**
   * Base cobrada **acumulada** del contrato y del propietario, incluido este cobro, en centavos: lo que el
   * propietario cobró por las líneas que son base (`FeeBase`), neto de reversas. Nunca incluye punitorios.
   */
  readonly cumulativeBase: bigint;
  /** Honorarios del contrato en basis points (`LeaseContract.adminFeeBp`, 0 a 2.500). */
  readonly feeBp: number;
  /** Honorarios ya retenidos al propietario por ese contrato, neto de reversas. */
  readonly alreadyWithheld: bigint;
}

/**
 * Honorarios de administración de **un** cobro para **un** propietario (casos de oro §0):
 * `redondeo(base acumulada × bp / 10.000) − honorarios ya retenidos`. Al acumular, los pagos parciales suman
 * exactamente lo mismo que un pago total (CO-03: 1.170.000 + 1.830.000 = 3.000.000).
 *
 * Lanza `RangeError` si el resultado fuera negativo: `alreadyWithheld` no puede superar lo que corresponde a la
 * base acumulada (los datos de entrada serían inconsistentes).
 */
export function computeFee(input: ComputeFeeInput): bigint {
  if (typeof input.cumulativeBase !== "bigint" || typeof input.alreadyWithheld !== "bigint") {
    throw new TypeError("Los importes deben ser bigint");
  }
  if (input.cumulativeBase < 0n) throw new RangeError("La base acumulada no puede ser negativa");
  if (input.alreadyWithheld < 0n) {
    throw new RangeError("Los honorarios ya retenidos no pueden ser negativos");
  }
  if (!Number.isInteger(input.feeBp) || input.feeBp < 0 || input.feeBp > ADMIN_FEE_BP_MAX) {
    throw new RangeError("Los honorarios no son válidos");
  }
  const fee = roundHalfUp(input.cumulativeBase * BigInt(input.feeBp), BP) - input.alreadyWithheld;
  if (fee < 0n) {
    throw new RangeError(
      "Los honorarios ya retenidos superan lo que corresponde a la base acumulada",
    );
  }
  return fee;
}

// ---------------------------------------------------------------------------------------------------------------
// Deuda
// ---------------------------------------------------------------------------------------------------------------

/** Una línea de una cuota emitida, tal como la lee el cobro. */
export interface AllocatableLine {
  /** `InstallmentLine.id`. */
  readonly id: string;
  /** Orden de imputación dentro de la cuota (≥ 1). */
  readonly position: number;
  readonly kind: InstallmentLineKind;
  /** Con signo, como se guarda: un `discount` es negativo. */
  readonly amount: bigint;
  /** Capital ya imputado a esta línea por cobros vigentes (neto de reversas). ≥ 0. */
  readonly paidAmount: bigint;
}

/** Una cuota abierta (`issued` o `partial`) con lo que hace falta para imputar un cobro. */
export interface AllocatableInstallment {
  readonly id: string;
  /** Día 1 del mes de la cuota: define «más vieja primero». */
  readonly periodMonth: LocalDay;
  readonly dueDate: LocalDay;
  /** Desde qué día corren los punitorios del saldo vigente (`Installment.interestFromDate`). */
  readonly interestFromDate: LocalDay;
  /** Punitorios ya devengados por días anteriores y todavía impagos (`Installment.lateFeeUnpaid`). */
  readonly lateFeeUnpaid: bigint;
  /** Fecha del último cobro vigente de la cuota, o `null` si no tuvo: un cobro no puede ser anterior. */
  readonly lastPaymentOn: LocalDay | null;
  readonly lines: readonly AllocatableLine[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Monto efectivo de cada línea: los **descuentos reducen el alquiler** (modelo-datos §8.3.3) y, si el descuento
 * supera al alquiler, las líneas siguientes por posición. La suma de los montos efectivos es el total de la cuota
 * (Σ de las líneas con signo). Un descuento no se imputa: su monto efectivo es 0. Devuelve un mapa por `id`.
 * Lanza `RangeError` si una línea tiene un signo que no corresponde a su tipo o si los descuentos superan lo que
 * hay para descontar (el total de una cuota nunca queda negativo).
 */
export function effectiveLineAmounts(lines: readonly AllocatableLine[]): Map<string, bigint> {
  const ordered = [...lines].sort((a, b) => a.position - b.position || compareText(a.id, b.id));
  let discountPool = 0n;
  for (const line of ordered) {
    if (line.kind === "discount") {
      if (line.amount >= 0n) throw new RangeError("Un descuento debe ser un monto negativo");
      discountPool += -line.amount;
    } else if (line.amount <= 0n) {
      throw new RangeError("El monto de la línea debe ser mayor a cero");
    }
  }
  const effective = new Map<string, bigint>();
  for (const line of ordered) {
    if (line.kind === "discount") {
      effective.set(line.id, 0n);
      continue;
    }
    const absorbed = discountPool < line.amount ? discountPool : line.amount;
    discountPool -= absorbed;
    effective.set(line.id, line.amount - absorbed);
  }
  if (discountPool > 0n) throw new RangeError("Los descuentos superan el total de la cuota");
  return effective;
}

export interface DebtLine {
  readonly id: string;
  readonly position: number;
  readonly kind: InstallmentLineKind;
  /** Capital que falta cobrar de la línea (≥ 0), ya neto de descuentos y de lo cobrado. */
  readonly pendingAmount: bigint;
}

export interface InstallmentDebt {
  readonly installmentId: string;
  readonly periodMonth: LocalDay;
  readonly dueDate: LocalDay;
  /** Días de atraso desde el vencimiento a `asOf`: 0 si no venció. */
  readonly daysOverdue: number;
  /** Capital pendiente: Σ de lo que falta cobrar de las líneas. */
  readonly capitalPending: bigint;
  /** Punitorios de días anteriores todavía impagos. */
  readonly lateFeeUnpaid: bigint;
  /** Punitorio devengado desde `interestFromDate` hasta `asOf` sobre el saldo. */
  readonly lateFeeAccrued: bigint;
  /** `lateFeeUnpaid + lateFeeAccrued`. */
  readonly lateFeeDue: bigint;
  /** `capitalPending + lateFeeDue`: lo que cancela la cuota a `asOf`. */
  readonly totalDue: bigint;
  readonly lines: readonly DebtLine[];
}

/**
 * Deuda de una cuota a una fecha (L17, `GET /contracts/:id/debt`): capital pendiente por línea, punitorios
 * impagos y punitorio devengado a `asOf`. Lanza `RangeError` si lo cobrado de una línea supera su monto efectivo.
 */
export function computeInstallmentDebt(
  installment: AllocatableInstallment,
  dailyBp: number,
  asOf: LocalDay,
): InstallmentDebt {
  if (installment.lateFeeUnpaid < 0n) {
    throw new RangeError("Los punitorios impagos no pueden ser negativos");
  }
  const effective = effectiveLineAmounts(installment.lines);
  const lines: DebtLine[] = [];
  let capitalPending = 0n;
  for (const line of [...installment.lines].sort(
    (a, b) => a.position - b.position || compareText(a.id, b.id),
  )) {
    if (line.paidAmount < 0n) throw new RangeError("Lo cobrado de una línea no puede ser negativo");
    const pending = (effective.get(line.id) ?? 0n) - line.paidAmount;
    if (pending < 0n) throw new RangeError("Lo cobrado de una línea supera su monto");
    capitalPending += pending;
    lines.push({ id: line.id, position: line.position, kind: line.kind, pendingAmount: pending });
  }
  const lateFeeAccrued = computeLateFee({
    capitalBalance: capitalPending,
    dailyBp,
    interestFromDate: installment.interestFromDate,
    asOf,
  });
  const lateFeeDue = installment.lateFeeUnpaid + lateFeeAccrued;
  const overdue = localDaysBetween(installment.dueDate, asOf);
  return {
    installmentId: installment.id,
    periodMonth: installment.periodMonth,
    dueDate: installment.dueDate,
    daysOverdue: overdue > 0 ? overdue : 0,
    capitalPending,
    lateFeeUnpaid: installment.lateFeeUnpaid,
    lateFeeAccrued,
    lateFeeDue,
    totalDue: capitalPending + lateFeeDue,
    lines,
  };
}

/** Las cuotas más viejas primero: por `periodMonth`, después `dueDate` y `id` (orden total y estable). */
export function sortInstallmentsOldestFirst<T extends { periodMonth: LocalDay; id: string }>(
  installments: readonly T[],
): T[] {
  return [...installments].sort(
    (a, b) => compareText(a.periodMonth, b.periodMonth) || compareText(a.id, b.id),
  );
}

export interface ContractDebt {
  readonly asOf: LocalDay;
  /** Cuotas con deuda, más viejas primero. */
  readonly installments: readonly InstallmentDebt[];
  readonly capitalPending: bigint;
  readonly lateFeeDue: bigint;
  readonly totalDue: bigint;
}

/** Deuda de un contrato a una fecha: las cuotas con algo para cobrar, más viejas primero, y sus totales. */
export function computeContractDebt(
  installments: readonly AllocatableInstallment[],
  dailyBp: number,
  asOf: LocalDay,
): ContractDebt {
  const debts = sortInstallmentsOldestFirst(installments)
    .map((i) => computeInstallmentDebt(i, dailyBp, asOf))
    .filter((d) => d.totalDue > 0n);
  let capitalPending = 0n;
  let lateFeeDue = 0n;
  for (const debt of debts) {
    capitalPending += debt.capitalPending;
    lateFeeDue += debt.lateFeeDue;
  }
  return {
    asOf,
    installments: debts,
    capitalPending,
    lateFeeDue,
    totalDue: capitalPending + lateFeeDue,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Imputación
// ---------------------------------------------------------------------------------------------------------------

export interface AllocatePaymentInput {
  /** Monto del cobro en centavos, > 0. */
  readonly amount: bigint;
  /** Fecha del cobro (`LeasePayment.receivedOn`). */
  readonly receivedOn: LocalDay;
  /** Hoy en el día local del tenant (el `Clock` inyectado): el cobro no puede ser futuro. */
  readonly today: LocalDay;
  /** `owner`: puede fechar un cobro a más de 62 días (queda en `AuditLog`). Por defecto, no. */
  readonly canBackdateBeyondLimit?: boolean | undefined;
  /** Moneda del contrato. */
  readonly currency: ManagementCurrency;
  /** Moneda de la caja donde entra el cobro: si es otra, `CURRENCY_MISMATCH` (O-4). */
  readonly cashAccountCurrency: ManagementCurrency;
  /** Tasa punitoria diaria del contrato en basis points. */
  readonly lateFeeDailyBp: number;
  /** Cuotas abiertas del contrato (`issued` o `partial`), en cualquier orden. */
  readonly installments: readonly AllocatableInstallment[];
}

/** Una imputación (`PaymentAllocation`): a una línea de una cuota o a los punitorios de una cuota. */
export interface AllocationItem {
  readonly installmentId: string;
  readonly periodMonth: LocalDay;
  /** `null` en un punitorio. */
  readonly installmentLineId: string | null;
  /** Tipo de la línea imputada; `null` en un punitorio. Sirve para la base de los honorarios. */
  readonly lineKind: InstallmentLineKind | null;
  readonly kind: PaymentAllocationKind;
  /** > 0. */
  readonly amount: bigint;
}

/** Cómo queda una cuota tocada por el cobro. */
export interface InstallmentAllocationResult {
  readonly installmentId: string;
  readonly periodMonth: LocalDay;
  readonly dueDate: LocalDay;
  readonly daysOverdue: number;
  readonly capitalPendingBefore: bigint;
  /** Punitorio devengado desde `interestFromDate` hasta la fecha del cobro. */
  readonly lateFeeAccrued: bigint;
  /** `lateFeeUnpaid` previo + devengado. */
  readonly lateFeeDue: bigint;
  /** Lo imputado a punitorios de esta cuota. */
  readonly lateFeeAllocated: bigint;
  /** Resto de punitorios que queda impago (`Installment.lateFeeUnpaid` después del cobro). */
  readonly lateFeeUnpaidAfter: bigint;
  /** Lo imputado a capital de esta cuota. */
  readonly principalAllocated: bigint;
  readonly capitalPendingAfter: bigint;
  /** `Installment.paidAmount` después del cobro (capital cobrado, sin punitorios, sumado lo anterior). */
  readonly paidAmountAfter: bigint;
  /** Estado de la cuota después del cobro (`issued`, `partial` o `paid`). */
  readonly statusAfter: Extract<InstallmentStatus, "issued" | "partial" | "paid">;
  /** `Installment.interestFromDate` después del cobro: avanza a la fecha del cobro. */
  readonly interestFromDateAfter: LocalDay;
}

export interface AllocatePaymentResult {
  readonly amount: bigint;
  /** Σ de las imputaciones a líneas (`LeasePayment.principalAmount`). */
  readonly principalAmount: bigint;
  /** Σ de las imputaciones a punitorios (`LeasePayment.lateFeeAmount`). */
  readonly lateFeeAmount: bigint;
  /** Deuda total a la fecha antes del cobro (capital + punitorios). */
  readonly totalDebtBefore: bigint;
  /** En orden de imputación: cuotas más viejas primero; en cada una, el punitorio y las líneas por posición. */
  readonly allocations: readonly AllocationItem[];
  /** Solo las cuotas que recibieron algo, más viejas primero. */
  readonly installments: readonly InstallmentAllocationResult[];
}

/**
 * Imputa un cobro (L17, D47.6): a las cuotas **más viejas primero**; en cada una, **primero el punitorio** y
 * después las líneas por `position`. `Σ allocations = amount` siempre (INV-11). Un cobro menor que los
 * punitorios paga punitorios parcialmente y no toca el capital (CO-03b); el resto queda en `lateFeeUnpaidAfter`.
 * La cuota tocada avanza `interestFromDate` a la fecha del cobro (sin retroceder antes del vencimiento).
 *
 * Errores (`PaymentRuleError`, en el orden de L17): `CURRENCY_MISMATCH` (la caja es de otra moneda),
 * `BACKDATE_NOT_ALLOWED` (fecha futura, a más de 62 días sin permiso o anterior al último cobro de una cuota),
 * `NOTHING_TO_ALLOCATE` (no hay deuda a la fecha) y `PAYMENT_EXCEEDS_DEBT` (el monto supera la deuda más los
 * punitorios: no hay pagos adelantados en la v1, O-3). Un monto ≤ 0 o una fecha inexistente lanzan `RangeError`.
 */
export function allocatePayment(input: AllocatePaymentInput): AllocatePaymentResult {
  if (typeof input.amount !== "bigint") throw new TypeError("El monto debe ser un bigint");
  if (input.amount <= 0n) throw new RangeError("El monto del cobro debe ser mayor a cero");
  if (input.amount > MAX_MANAGEMENT_AMOUNT_BIGINT) {
    throw new RangeError("El monto del cobro es demasiado alto");
  }

  if (input.currency !== input.cashAccountCurrency) {
    throw new PaymentRuleError(
      "CURRENCY_MISMATCH",
      "La caja es de otra moneda que el contrato: no se convierten monedas",
    );
  }

  const dateCheck = classifyOccurredOn(input.receivedOn, input.today);
  if (dateCheck === "future") {
    throw new PaymentRuleError("BACKDATE_NOT_ALLOWED", "La fecha del cobro no puede ser futura");
  }
  if (dateCheck === "too_old" && input.canBackdateBeyondLimit !== true) {
    throw new PaymentRuleError(
      "BACKDATE_NOT_ALLOWED",
      "La fecha del cobro es demasiado antigua: solo el dueño puede cargarla",
    );
  }

  const ordered = sortInstallmentsOldestFirst(input.installments);
  const debts = ordered.map((i) =>
    computeInstallmentDebt(i, input.lateFeeDailyBp, input.receivedOn),
  );

  for (const [index, installment] of ordered.entries()) {
    const debt = debts[index];
    if (
      debt !== undefined &&
      debt.totalDue > 0n &&
      installment.lastPaymentOn !== null &&
      input.receivedOn < installment.lastPaymentOn
    ) {
      throw new PaymentRuleError(
        "BACKDATE_NOT_ALLOWED",
        "La fecha del cobro es anterior al último cobro de la cuota",
      );
    }
  }

  const totalDebtBefore = debts.reduce((sum, d) => sum + d.totalDue, 0n);
  if (totalDebtBefore === 0n) {
    throw new PaymentRuleError("NOTHING_TO_ALLOCATE", "El contrato no tiene deuda a esa fecha");
  }
  if (input.amount > totalDebtBefore) {
    throw new PaymentRuleError(
      "PAYMENT_EXCEEDS_DEBT",
      "El cobro supera la deuda más los punitorios: no se admiten pagos adelantados",
    );
  }

  let remaining = input.amount;
  let principalAmount = 0n;
  let lateFeeAmount = 0n;
  const allocations: AllocationItem[] = [];
  const touched: InstallmentAllocationResult[] = [];

  for (const [index, installment] of ordered.entries()) {
    if (remaining === 0n) break;
    const debt = debts[index];
    if (debt === undefined || debt.totalDue === 0n) continue;

    let lateFeeAllocated = 0n;
    let principalAllocated = 0n;

    if (debt.lateFeeDue > 0n) {
      lateFeeAllocated = remaining < debt.lateFeeDue ? remaining : debt.lateFeeDue;
      remaining -= lateFeeAllocated;
      allocations.push({
        installmentId: installment.id,
        periodMonth: installment.periodMonth,
        installmentLineId: null,
        lineKind: null,
        kind: "late_fee",
        amount: lateFeeAllocated,
      });
    }
    for (const line of debt.lines) {
      if (remaining === 0n) break;
      if (line.pendingAmount === 0n) continue;
      const take = remaining < line.pendingAmount ? remaining : line.pendingAmount;
      remaining -= take;
      principalAllocated += take;
      allocations.push({
        installmentId: installment.id,
        periodMonth: installment.periodMonth,
        installmentLineId: line.id,
        lineKind: line.kind,
        kind: "line",
        amount: take,
      });
    }

    const allocatedHere = lateFeeAllocated + principalAllocated;
    if (allocatedHere === 0n) continue;
    lateFeeAmount += lateFeeAllocated;
    principalAmount += principalAllocated;

    const total = installment.lines.reduce((sum, l) => sum + l.amount, 0n);
    const paidBefore = installment.lines.reduce((sum, l) => sum + l.paidAmount, 0n);
    const paidAmountAfter = paidBefore + principalAllocated;
    touched.push({
      installmentId: installment.id,
      periodMonth: installment.periodMonth,
      dueDate: installment.dueDate,
      daysOverdue: debt.daysOverdue,
      capitalPendingBefore: debt.capitalPending,
      lateFeeAccrued: debt.lateFeeAccrued,
      lateFeeDue: debt.lateFeeDue,
      lateFeeAllocated,
      lateFeeUnpaidAfter: debt.lateFeeDue - lateFeeAllocated,
      principalAllocated,
      capitalPendingAfter: debt.capitalPending - principalAllocated,
      paidAmountAfter,
      statusAfter: deriveInstallmentStatus(paidAmountAfter, total),
      interestFromDateAfter:
        input.receivedOn > installment.interestFromDate
          ? input.receivedOn
          : installment.interestFromDate,
    });
  }

  return {
    amount: input.amount,
    principalAmount,
    lateFeeAmount,
    totalDebtBefore,
    allocations,
    installments: touched,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Caja del cobro
// ---------------------------------------------------------------------------------------------------------------

/**
 * Resultado de `checkPaymentCashAccount`: `CURRENCY_MISMATCH` y `CASH_ACCOUNT_CUSTODY_INVALID` son códigos de la
 * API (422); `CASH_METHOD_REQUIRES_CASH_BOX` es la regla L17-22 (un cobro `cash` exige una caja de efectivo) y la
 * API la responde como 422 `VALIDATION_ERROR` sobre el campo `method`.
 */
export type PaymentCashAccountIssue =
  "CURRENCY_MISMATCH" | "CASH_ACCOUNT_CUSTODY_INVALID" | "CASH_METHOD_REQUIRES_CASH_BOX";

/**
 * Valida la caja de un cobro (L17-06, L17-07, L17-22): misma moneda que el contrato, custodia de **terceros**
 * (el alquiler cobrado es plata de los propietarios) y, si el medio es `cash`, una caja de efectivo. Devuelve el
 * primer problema o `null`. El orden es el de L17.
 */
export function checkPaymentCashAccount(input: {
  readonly contractCurrency: ManagementCurrency;
  readonly cashAccount: {
    readonly currency: ManagementCurrency;
    readonly kind: CashAccountKind;
    readonly custody: CashCustody;
  };
  readonly method: PaymentMethod;
}): PaymentCashAccountIssue | null {
  if (input.cashAccount.currency !== input.contractCurrency) return "CURRENCY_MISMATCH";
  if (input.cashAccount.custody !== "third_party") return "CASH_ACCOUNT_CUSTODY_INVALID";
  if (input.method === "cash" && input.cashAccount.kind !== "cash") {
    return "CASH_METHOD_REQUIRES_CASH_BOX";
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reparto entre propietarios
// ---------------------------------------------------------------------------------------------------------------

export interface PaymentOwnerInput {
  /** `personId` del propietario: define el orden del reparto. */
  readonly personId: string;
  readonly shareBp: number;
}

/** Lo que el contrato y el propietario ya acumulan de cobros anteriores vigentes (neto de reversas). */
export interface OwnerPreviousTotals {
  readonly personId: string;
  /** Base de honorarios cobrada hasta ahora por ese propietario en el contrato. */
  readonly baseCollected: bigint;
  /** Honorarios ya retenidos a ese propietario en el contrato. */
  readonly feeWithheld: bigint;
}

export interface ComputeOwnerSharesInput {
  readonly allocations: readonly Pick<AllocationItem, "kind" | "lineKind" | "amount">[];
  /** Propietarios del contrato al firmar (inmutables); los porcentajes suman 10.000. */
  readonly owners: readonly PaymentOwnerInput[];
  readonly lateFeeDestination: LateFeeDestination;
  readonly feeBp: number;
  readonly feeBase: FeeBase;
  readonly previous?: readonly OwnerPreviousTotals[] | undefined;
}

export interface OwnerShareResult {
  readonly personId: string;
  /** Capital imputado que se acredita al propietario por su porcentaje, sumado línea por línea. */
  readonly grossAmount: bigint;
  /** Punitorios asignados al propietario (0 si el contrato los destina a la inmobiliaria). */
  readonly lateFeeAmount: bigint;
  /** Base de honorarios de este cobro para este propietario. */
  readonly baseAmount: bigint;
  /** Honorarios retenidos en este cobro (acumulados menos ya retenidos). */
  readonly feeAmount: bigint;
  /** `grossAmount + lateFeeAmount − feeAmount`. */
  readonly netAmount: bigint;
  /** Base cobrada acumulada después de este cobro (para el próximo `computeFee`). */
  readonly baseCollectedAfter: bigint;
  readonly feeWithheldAfter: bigint;
}

export interface ComputeOwnerSharesResult {
  /** Ordenados por `personId`. */
  readonly owners: readonly OwnerShareResult[];
  /** Punitorios para la inmobiliaria (Haber `4.4`): todo el punitorio si el destino es `agency`, si no 0. */
  readonly agencyLateFeeAmount: bigint;
}

/**
 * Reparte un cobro entre propietarios (L17-19, L17-20; casos de oro §0): cada **línea** imputada se divide con
 * `splitByShares` (acumulado por prefijos), igual que al emitir la cuota; los punitorios, si el destino es
 * `owner`, se dividen **una sola vez** sobre el total (una sola partida por propietario en el libro). Honorarios
 * por propietario con `computeFee` sobre la base acumulada: con `feeBase = rent` solo cuentan las líneas de
 * alquiler (ya netas de descuentos); con `owner_collected`, todas las líneas; **nunca los punitorios**.
 *
 * Para un cobro con un solo propietario reproduce CO-03 (neto 18.330.000 y honorarios 1.170.000), CO-05 y CO-06.
 * Lanza `RangeError` si los porcentajes no son válidos o `previous` nombra a alguien que no es propietario.
 */
export function computeOwnerShares(input: ComputeOwnerSharesInput): ComputeOwnerSharesResult {
  const shares: ShareInput[] = input.owners.map((o) => ({ id: o.personId, shareBp: o.shareBp }));
  const ids = new Set(shares.map((s) => s.id));
  const previous = new Map<string, OwnerPreviousTotals>();
  for (const p of input.previous ?? []) {
    if (!ids.has(p.personId))
      throw new RangeError("Los acumulados nombran a quien no es propietario");
    previous.set(p.personId, p);
  }

  const gross = new Map<string, bigint>();
  const base = new Map<string, bigint>();
  const lateFee = new Map<string, bigint>();
  for (const id of ids) {
    gross.set(id, 0n);
    base.set(id, 0n);
    lateFee.set(id, 0n);
  }

  let lateFeeTotal = 0n;
  for (const allocation of input.allocations) {
    if (allocation.amount <= 0n) throw new RangeError("Una imputación debe ser mayor a cero");
    if (allocation.kind === "late_fee") {
      lateFeeTotal += allocation.amount;
      continue;
    }
    if (allocation.lineKind === null || allocation.lineKind === "discount") {
      throw new RangeError("Una imputación a línea debe indicar un tipo de línea que se cobra");
    }
    const countsForFee = input.feeBase === "owner_collected" || allocation.lineKind === "rent";
    for (const part of splitByShares(allocation.amount, shares)) {
      gross.set(part.id, (gross.get(part.id) ?? 0n) + part.amount);
      if (countsForFee) base.set(part.id, (base.get(part.id) ?? 0n) + part.amount);
    }
  }

  let agencyLateFeeAmount = 0n;
  if (lateFeeTotal > 0n) {
    if (input.lateFeeDestination === "owner") {
      for (const part of splitByShares(lateFeeTotal, shares)) lateFee.set(part.id, part.amount);
    } else {
      agencyLateFeeAmount = lateFeeTotal;
    }
  }

  const owners = [...ids].sort(compareText).map((personId): OwnerShareResult => {
    const prior = previous.get(personId);
    const baseAmount = base.get(personId) ?? 0n;
    const baseCollectedAfter = (prior?.baseCollected ?? 0n) + baseAmount;
    const feeAmount = computeFee({
      cumulativeBase: baseCollectedAfter,
      feeBp: input.feeBp,
      alreadyWithheld: prior?.feeWithheld ?? 0n,
    });
    const grossAmount = gross.get(personId) ?? 0n;
    const lateFeeAmount = lateFee.get(personId) ?? 0n;
    return {
      personId,
      grossAmount,
      lateFeeAmount,
      baseAmount,
      feeAmount,
      netAmount: grossAmount + lateFeeAmount - feeAmount,
      baseCollectedAfter,
      feeWithheldAfter: (prior?.feeWithheld ?? 0n) + feeAmount,
    };
  });

  return { owners, agencyLateFeeAmount };
}
