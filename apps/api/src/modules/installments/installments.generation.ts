import {
  RENT_LINE_DESCRIPTION,
  computeInstallmentTotal,
  installmentDueDate,
  installmentLineKindOrder,
  isPartialInstallmentPeriod,
  isTemplateActiveInPeriod,
  periodMonthOf,
  planInstallment,
  signedLineAmount,
  type AdjustmentStatus,
  type InstallmentReviewReason,
  type InstallmentTemplateInput,
  type LeaseIndexType,
  type PlanInstallmentInput,
  type PlannedInstallment,
  type PlannedInstallmentLine,
} from "@smartprop/shared";

/**
 * Reglas puras de la generacion de cuotas (L15, D48 O-31 a O-37) que el contrato de `packages/shared` no cubre: cuando un ajuste
 * bloquea el periodo, que alquiler rige en un periodo y como se arma el borrador cuando el total no da. Sin base ni reloj: «hoy»
 * llega siempre como argumento.
 */

/** Estado de un ajuste del contrato (solo lo que la generacion necesita). */
export interface AdjustmentState {
  effectivePeriod: string;
  status: AdjustmentStatus;
  newAmount: number | null;
}

export interface AdjustmentGridTerms {
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  adjustmentAnchor: string | null;
  firstInstallmentPeriod: string;
  endDate: string;
  terminatedOn: string | null;
}

/** `true` si el ajuste todavia no se resolvio (`pending_index` o `proposed`). Un `reverted` cuenta como resuelto (D48 O-31). */
export function isOpenAdjustment(status: AdjustmentStatus): boolean {
  return status === "pending_index" || status === "proposed";
}

/** Meses enteros entre dos dias 1 (`to` posterior a `from` es positivo). */
function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth] = from.split("-").map(Number) as [number, number];
  const [toYear, toMonth] = to.split("-").map(Number) as [number, number];
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}

/**
 * `true` si un ajuste de alquiler impide generar la cuota de `period` (L15-08, D48 O-34, O-31, O-33):
 *  - hay un ajuste **abierto** (`pending_index` o `proposed`) de ese periodo o de uno anterior: el alquiler todavia no esta
 *    decidido (el N+1 no se resuelve hasta que el N este resuelto, y la cuota espera a ambos);
 *  - o el periodo cae en la grilla de ajustes del contrato (`mes(adjustmentAnchor) + k × adjustEveryMonths`, k ≥ 1, dentro del
 *    plazo y sin ser anterior al primer periodo con cuota) y **no existe todavia** su ajuste: el job `adjustments-prepare` lo va a
 *    crear. Sin esperarlo se emitiria la cuota con el alquiler viejo.
 * Un ajuste `applied`, `skipped` o `reverted` del periodo no bloquea. Un contrato sin indice no tiene grilla.
 */
export function adjustmentBlocksPeriod(
  period: string,
  adjustments: readonly AdjustmentState[],
  terms: AdjustmentGridTerms,
): boolean {
  if (adjustments.some((a) => a.effectivePeriod <= period && isOpenAdjustment(a.status))) {
    return true;
  }
  if (adjustments.some((a) => a.effectivePeriod === period)) return false;
  if (terms.indexType === "none" || terms.adjustEveryMonths === null) return false;
  if (terms.adjustmentAnchor === null) return false;
  if (period < terms.firstInstallmentPeriod) return false;
  const limit =
    terms.terminatedOn !== null && terms.terminatedOn < terms.endDate
      ? terms.terminatedOn
      : terms.endDate;
  if (period > periodMonthOf(limit)) return false;
  const offset = monthsBetween(periodMonthOf(terms.adjustmentAnchor), period);
  return offset >= terms.adjustEveryMonths && offset % terms.adjustEveryMonths === 0;
}

/**
 * Alquiler vigente en `period`: el `newAmount` del ajuste **aplicado** de mayor `effectivePeriod` que no pase de `period`, o el alquiler
 * base. Se calcula por periodo (y no con el alquiler actual del contrato) para que una cuota atrasada lleve el alquiler de SU mes.
 */
export function rentAmountForPeriod(
  period: string,
  baseRentAmount: number,
  adjustments: readonly AdjustmentState[],
): number {
  let rent = baseRentAmount;
  let from = "";
  for (const adjustment of adjustments) {
    if (
      adjustment.status === "applied" &&
      adjustment.newAmount !== null &&
      adjustment.effectivePeriod <= period &&
      adjustment.effectivePeriod > from
    ) {
      rent = adjustment.newAmount;
      from = adjustment.effectivePeriod;
    }
  }
  return rent;
}

/** Lineas de la cuota en el mismo orden y con los mismos montos que `planInstallment` (se usa cuando el total no permite emitir). */
export function plannedLinesOf(input: PlanInstallmentInput): PlannedInstallmentLine[] {
  const partial = isPartialInstallmentPeriod(input.periodMonth, input);
  const lines: PlannedInstallmentLine[] = [
    {
      kind: "rent",
      description: RENT_LINE_DESCRIPTION,
      amount: partial ? null : input.rentAmount,
      templateId: null,
    },
  ];
  for (const template of input.templates) {
    if (!isTemplateActiveInPeriod(template, input.periodMonth)) continue;
    lines.push({
      kind: template.kind,
      description: template.description,
      amount: template.amount === null ? null : signedLineAmount(template.kind, template.amount),
      templateId: template.id,
    });
  }
  return lines
    .map((line, index) => ({ line, index }))
    .sort(
      (a, b) =>
        installmentLineKindOrder(a.line.kind) - installmentLineKindOrder(b.line.kind) ||
        a.index - b.index,
    )
    .map((x) => x.line);
}

export interface InstallmentDraftPlan extends PlannedInstallment {
  /** Gasto del que cada linea es reintegro, en el orden de `lines` (de su cargo programado). */
  readonly reimbursements: readonly (string | null)[];
}

/**
 * Cuota de un periodo: `planInstallment` cuando el total es de al menos 1; si el total da cero o negativo (descuentos mayores que
 * el alquiler, D48 O-37) la cuota queda en **borrador** con el total provisional y un motivo (nunca se emite ni se asienta).
 * Motivo: `partial_period` si el periodo es incompleto; `variable_amount` si falta un monto; si no, `negative_total`.
 * Lanza `RangeError` si el alquiler o un cargo no son validos (un dato corrupto: el job lo registra y sigue con el resto).
 */
export function planInstallmentDraft(
  input: PlanInstallmentInput,
  reimbursesByTemplate: ReadonlyMap<string, string | null> = new Map(),
): InstallmentDraftPlan {
  if (!Number.isSafeInteger(input.rentAmount) || input.rentAmount < 1) {
    throw new RangeError("El alquiler vigente no es válido");
  }
  const lines = plannedLinesOf(input);
  const total = Number(
    computeInstallmentTotal(
      lines.filter((l) => l.amount !== null).map((l) => ({ amount: l.amount as number })),
    ),
  );
  const partial = isPartialInstallmentPeriod(input.periodMonth, input);
  // Con el total >= 1 el contrato de `shared` arma la cuota completa (emitible o borrador por periodo parcial o monto variable).
  // Un periodo parcial o con un monto variable pendiente puede dar un total provisional <= 0 (su monto falta cargarse): sigue
  // siendo un borrador por ese motivo, no por el total.
  const planned: PlannedInstallment =
    total >= 1
      ? planInstallment(input)
      : {
          periodMonth: input.periodMonth,
          dueDate: installmentDueDate(input.periodMonth, input.dueDay),
          lines,
          totalAmount: total,
          status: "draft",
          reviewReason: draftReason(partial, lines),
        };
  return {
    ...planned,
    reimbursements: planned.lines.map((line) =>
      line.templateId === null ? null : (reimbursesByTemplate.get(line.templateId) ?? null),
    ),
  };
}

function draftReason(
  partial: boolean,
  lines: readonly PlannedInstallmentLine[],
): InstallmentReviewReason {
  if (partial) return "partial_period";
  if (lines.some((line) => line.amount === null)) return "variable_amount";
  return "negative_total";
}

/** Cargos programados del contrato en la forma que pide `planInstallment` (descripcion y monto tal cual; el descuento se firma al armar la linea). */
export function templatesForPlan(
  templates: readonly {
    id: string;
    kind: InstallmentTemplateInput["kind"];
    description: string;
    amount: number | null;
    fromPeriod: string;
    toPeriod: string | null;
  }[],
): InstallmentTemplateInput[] {
  return templates.map((t) => ({
    id: t.id,
    kind: t.kind,
    description: t.description,
    amount: t.amount,
    fromPeriod: t.fromPeriod,
    toPeriod: t.toPeriod,
  }));
}
