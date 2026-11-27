import {
  ADMIN_FEE_BP_MAX,
  CONTRACT_LINE_KINDS,
  FEE_BASES,
  LATE_FEE_DESTINATIONS,
  LATE_FEE_DAILY_BP_MAX,
  LEASE_DUE_DAY_MAX,
  LEASE_DUE_DAY_MIN,
  LEASE_INDEX_TYPES,
  LEASE_REGIMES,
  LEASE_REGIME_RULES,
  LineTemplateDescriptionSchema,
  LocalDaySchema,
  MANAGEMENT_CURRENCIES,
  MAX_INDEX_LAG_DAYS,
  MAX_INDEX_LAG_MONTHS,
  MAX_GUARANTORS_PER_CONTRACT,
  MAX_LINE_TEMPLATES_PER_CONTRACT,
  MAX_MANAGEMENT_AMOUNT,
  checkAdjustPeriodicity,
  checkLeaseDates,
  checkLeaseRegime,
  isLocalDay,
  leaseRegimeMessage,
  resolveIndexLag,
  MAX_LEASE_TERM_MONTHS,
  type ContractLineKind,
  type FeeBase,
  type LateFeeDestination,
  type LeaseContractDetailDto,
  type LeaseIndexType,
  type LeaseRegime,
  type ManagementCurrency,
} from "@smartprop/shared";
import { z } from "zod";
import { minorToInput, parseMoneyInput } from "@/modules/property/lib/money";

/**
 * Formulario del alta guiada (G4). Todos los campos son texto (lo que escribe la persona); cada paso tiene su schema
 * y se valida solo cuando se guarda ese paso. Las reglas de la norma (regimen, indice, periodicidad, plazo) salen de
 * `packages/shared`: la API las vuelve a verificar y su error por campo se muestra junto al campo.
 */

export interface LineFormValue {
  kind: ContractLineKind;
  description: string;
  /** Vacio = monto variable (se carga cada mes). */
  amount: string;
  /** `AAAA-MM` (el `<input type="month">`). */
  fromMonth: string;
  toMonth: string;
}

export interface LeaseFormValues {
  // Paso 1
  propertyId: string;
  lesseeId: string;
  guarantorIds: string[];
  // Paso 2
  startDate: string;
  endDate: string;
  currency: ManagementCurrency;
  baseRent: string;
  dueDay: string;
  // Paso 3
  regime: LeaseRegime;
  indexType: LeaseIndexType;
  adjustEveryMonths: string;
  indexLagMonths: string;
  indexLagDays: string;
  notifyLessee: boolean;
  // Paso 4
  lateFeePercent: string;
  lateFeeDestination: LateFeeDestination;
  adminFeePercent: string;
  adminFeeBase: FeeBase;
  // Paso 5
  depositAmount: string;
  lineTemplates: LineFormValue[];
}

export const DEFAULT_REGIME: LeaseRegime = "dnu70_2023";
export const DEFAULT_DUE_DAY = "10";

export function emptyLeaseForm(): LeaseFormValues {
  return {
    propertyId: "",
    lesseeId: "",
    guarantorIds: [],
    startDate: "",
    endDate: "",
    currency: "ARS",
    baseRent: "",
    dueDay: DEFAULT_DUE_DAY,
    regime: DEFAULT_REGIME,
    indexType: "none",
    adjustEveryMonths: "",
    indexLagMonths: "",
    indexLagDays: "",
    notifyLessee: true,
    lateFeePercent: "0",
    lateFeeDestination: "owner",
    adminFeePercent: "0",
    adminFeeBase: "rent",
    depositAmount: "",
    lineTemplates: [],
  };
}

/** `2026-12-01` -> `2026-12` (el valor de `<input type="month">`). */
const monthOf = (period: string | null): string => (period ? period.slice(0, 7) : "");

export function leaseToForm(lease: LeaseContractDetailDto): LeaseFormValues {
  return {
    propertyId: lease.property.id,
    lesseeId: lease.lessee.id,
    guarantorIds: lease.guarantors.map((g) => g.id),
    startDate: lease.startDate,
    endDate: lease.endDate,
    currency: lease.currency,
    baseRent: minorToInput(lease.baseRentAmount),
    dueDay: String(lease.dueDay),
    regime: lease.regime,
    indexType: lease.indexType,
    adjustEveryMonths: lease.adjustEveryMonths === null ? "" : String(lease.adjustEveryMonths),
    indexLagMonths: lease.indexType === "ipc" ? String(lease.indexLagMonths) : "",
    indexLagDays: lease.indexType === "icl" ? String(lease.indexLagDays) : "",
    notifyLessee: lease.notifyLesseeOfAdjustments,
    lateFeePercent: minorToInput(lease.lateFeeDailyBp) || "0",
    lateFeeDestination: lease.lateFeeDestination,
    adminFeePercent: minorToInput(lease.adminFeeBp) || "0",
    adminFeeBase: lease.adminFeeBase,
    depositAmount: lease.depositAmount > 0 ? minorToInput(lease.depositAmount) : "",
    lineTemplates: lease.lineTemplates.map((line) => ({
      kind: line.kind,
      description: line.description,
      amount: minorToInput(line.amount),
      fromMonth: monthOf(line.fromPeriod),
      toMonth: monthOf(line.toPeriod),
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Utilidades de texto
// ---------------------------------------------------------------------------------------------------------------

/** Entero >= 0 de un texto (`null` si esta vacio o no es un entero). */
function wholeNumber(text: string): number | null {
  const value = text.trim();
  return /^\d+$/.test(value) ? Number(value) : null;
}

/** Monto o porcentaje de un texto: unidad minima / basis points; `null` si esta vacio o es invalido. */
export function amountOf(text: string): number | null {
  const parsed = parseMoneyInput(text);
  return parsed.ok ? parsed.minor : null;
}

/** Campo de monto: `positive` exige mayor que cero; `optional` deja pasar el vacio. */
function moneyField(
  label: string,
  options: { positive: boolean; optional?: boolean; max?: number; maxMessage?: string },
) {
  return z.string().superRefine((text, ctx) => {
    const parsed = parseMoneyInput(text);
    if (!parsed.ok) {
      ctx.addIssue({ code: "custom", message: parsed.message });
      return;
    }
    if (parsed.minor === null) {
      if (!options.optional) ctx.addIssue({ code: "custom", message: `${label} es obligatorio` });
      return;
    }
    if (options.positive && parsed.minor <= 0) {
      ctx.addIssue({ code: "custom", message: `${label} debe ser mayor a cero` });
    }
    if (parsed.minor > (options.max ?? MAX_MANAGEMENT_AMOUNT)) {
      ctx.addIssue({ code: "custom", message: options.maxMessage ?? `${label} es demasiado alto` });
    }
  });
}

function wholeField(label: string, min: number, max: number, optional = false) {
  return z.string().superRefine((text, ctx) => {
    if (text.trim() === "") {
      if (!optional) ctx.addIssue({ code: "custom", message: `${label} es obligatorio` });
      return;
    }
    const value = wholeNumber(text);
    if (value === null) {
      ctx.addIssue({ code: "custom", message: `${label} debe ser un número entero` });
    } else if (value < min || value > max) {
      ctx.addIssue({ code: "custom", message: `${label} tiene que estar entre ${min} y ${max}` });
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Pasos
// ---------------------------------------------------------------------------------------------------------------

export const Step1Schema = z.object({
  propertyId: z.uuid("Elegí el inmueble"),
  lesseeId: z.uuid("Elegí el inquilino"),
  guarantorIds: z
    .array(z.uuid("El garante no es válido"))
    .max(
      MAX_GUARANTORS_PER_CONTRACT,
      `Un contrato no puede tener más de ${MAX_GUARANTORS_PER_CONTRACT} garantes`,
    )
    .refine((ids) => new Set(ids).size === ids.length, "Un garante no puede repetirse"),
});

export const Step2Schema = z
  .object({
    startDate: LocalDaySchema,
    endDate: LocalDaySchema,
    currency: z.enum(MANAGEMENT_CURRENCIES, "Elegí la moneda"),
    baseRent: moneyField("El alquiler", { positive: true }),
    dueDay: wholeField("El día de vencimiento", LEASE_DUE_DAY_MIN, LEASE_DUE_DAY_MAX),
  })
  .superRefine((v, ctx) => {
    if (!isLocalDay(v.startDate) || !isLocalDay(v.endDate)) return;
    const issue = checkLeaseDates(v.startDate, v.endDate);
    if (issue === "end_not_after_start") {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "La fecha de fin debe ser posterior a la de inicio",
      });
    } else if (issue === "term_too_long") {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: `El plazo no puede superar los ${MAX_LEASE_TERM_MONTHS} meses`,
      });
    }
  });

export const Step3Schema = z
  .object({
    regime: z.enum(LEASE_REGIMES, "Elegí el régimen"),
    indexType: z.enum(LEASE_INDEX_TYPES, "Elegí el índice"),
    adjustEveryMonths: z.string(),
    indexLagMonths: z.string(),
    indexLagDays: z.string(),
    notifyLessee: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const adjust = wholeNumber(v.adjustEveryMonths);
    if (v.adjustEveryMonths.trim() !== "" && (adjust === null || adjust < 1 || adjust > 12)) {
      ctx.addIssue({
        code: "custom",
        path: ["adjustEveryMonths"],
        message: "La periodicidad tiene que estar entre 1 y 12 meses",
      });
      return;
    }
    const periodicity = checkAdjustPeriodicity(v.indexType, adjust);
    if (periodicity === "required") {
      ctx.addIssue({
        code: "custom",
        path: ["adjustEveryMonths"],
        message: "Indicá cada cuántos meses se ajusta el alquiler",
      });
    } else if (periodicity === "must_be_empty") {
      ctx.addIssue({
        code: "custom",
        path: ["adjustEveryMonths"],
        message: "Un contrato sin índice no tiene periodicidad de ajuste",
      });
    } else {
      const regime = checkLeaseRegime({
        regime: v.regime,
        indexType: v.indexType,
        adjustEveryMonths: adjust,
      });
      if (regime !== null) {
        ctx.addIssue({
          code: "custom",
          path: [regime === "index_type_not_allowed" ? "indexType" : "adjustEveryMonths"],
          message: leaseRegimeMessage(regime, v.regime),
        });
      }
    }
    if (v.indexType === "ipc") {
      const months = wholeNumber(v.indexLagMonths);
      if (months === null || months > MAX_INDEX_LAG_MONTHS) {
        ctx.addIssue({
          code: "custom",
          path: ["indexLagMonths"],
          message: `El desfase tiene que estar entre 0 y ${MAX_INDEX_LAG_MONTHS} meses`,
        });
      }
    }
    if (v.indexType === "icl") {
      const days = wholeNumber(v.indexLagDays);
      if (days === null || days > MAX_INDEX_LAG_DAYS) {
        ctx.addIssue({
          code: "custom",
          path: ["indexLagDays"],
          message: `El desfase tiene que estar entre 0 y ${MAX_INDEX_LAG_DAYS} días`,
        });
      }
    }
  });

export const Step4Schema = z.object({
  lateFeePercent: moneyField("Los punitorios", {
    positive: false,
    max: LATE_FEE_DAILY_BP_MAX,
    maxMessage: "Los punitorios no pueden superar 1 % por día",
  }),
  lateFeeDestination: z.enum(LATE_FEE_DESTINATIONS, "Indicá a quién van los punitorios"),
  adminFeePercent: moneyField("Los honorarios", {
    positive: false,
    max: ADMIN_FEE_BP_MAX,
    maxMessage: "Los honorarios no pueden superar 25 %",
  }),
  adminFeeBase: z.enum(FEE_BASES, "Elegí la base de los honorarios"),
});

const LineSchema = z
  .object({
    kind: z.enum(CONTRACT_LINE_KINDS, "Elegí el tipo de cargo"),
    description: LineTemplateDescriptionSchema,
    amount: moneyField("El monto", { positive: true, optional: true }),
    fromMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Elegí el mes de inicio"),
    toMonth: z.string().regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/, "El mes final no es válido"),
  })
  .refine((v) => v.toMonth === "" || v.toMonth >= v.fromMonth, {
    message: "El mes final no puede ser anterior al inicial",
    path: ["toMonth"],
  });

export const Step5Schema = z.object({
  depositAmount: moneyField("El depósito", { positive: false, optional: true }),
  lineTemplates: z
    .array(LineSchema)
    .max(
      MAX_LINE_TEMPLATES_PER_CONTRACT,
      `Un contrato no puede tener más de ${MAX_LINE_TEMPLATES_PER_CONTRACT} cargos`,
    ),
});

export const STEP_SCHEMAS = {
  1: Step1Schema,
  2: Step2Schema,
  3: Step3Schema,
  4: Step4Schema,
  5: Step5Schema,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Cuerpos para la API
// ---------------------------------------------------------------------------------------------------------------

const toPeriod = (month: string): string => `${month}-01`;

/**
 * Alta del borrador al terminar el paso 2. Regimen e indice arrancan en lo mas libre (DNU 70/2023, monto fijo) y se
 * eligen en el paso 3: la API exige ambos desde el alta.
 */
export function createBody(v: LeaseFormValues) {
  return {
    propertyId: v.propertyId,
    lesseeId: v.lesseeId,
    regime: DEFAULT_REGIME,
    startDate: v.startDate,
    endDate: v.endDate,
    currency: v.currency,
    baseRentAmount: amountOf(v.baseRent) ?? 0,
    indexType: "none" as const,
    dueDay: Number(v.dueDay),
    ...(v.guarantorIds.length > 0 ? { guarantorIds: v.guarantorIds } : {}),
  };
}

export function step1Body(v: LeaseFormValues) {
  return { lesseeId: v.lesseeId };
}

export function step2Body(v: LeaseFormValues) {
  return {
    startDate: v.startDate,
    endDate: v.endDate,
    currency: v.currency,
    baseRentAmount: amountOf(v.baseRent) ?? 0,
    dueDay: Number(v.dueDay),
  };
}

export function step3Body(v: LeaseFormValues) {
  const lag = resolveIndexLag(v.indexType, {
    indexLagMonths: wholeNumber(v.indexLagMonths) ?? undefined,
    indexLagDays: wholeNumber(v.indexLagDays) ?? undefined,
  });
  return {
    regime: v.regime,
    indexType: v.indexType,
    adjustEveryMonths: v.indexType === "none" ? null : wholeNumber(v.adjustEveryMonths),
    // Solo el desfase que aplica al indice: la API rechaza (422) `indexLagMonths` sin IPC e `indexLagDays` sin ICL, aunque
    // valgan 0, y ella resuelve el otro valor.
    ...(v.indexType === "ipc" ? { indexLagMonths: lag.indexLagMonths } : {}),
    ...(v.indexType === "icl" ? { indexLagDays: lag.indexLagDays } : {}),
    notifyLesseeOfAdjustments: v.notifyLessee,
  };
}

export function step4Body(v: LeaseFormValues) {
  const lateFeeDailyBp = amountOf(v.lateFeePercent) ?? 0;
  return {
    lateFeeDailyBp,
    lateFeeDestination: v.lateFeeDestination,
    adminFeeBp: amountOf(v.adminFeePercent) ?? 0,
    adminFeeBase: v.adminFeeBase,
  };
}

export function step5DepositBody(v: LeaseFormValues) {
  return { depositAmount: amountOf(v.depositAmount) ?? 0 };
}

export function step5LinesBody(v: LeaseFormValues) {
  return {
    lineTemplates: v.lineTemplates.map((line) => ({
      kind: line.kind,
      description: line.description.trim(),
      amount: amountOf(line.amount),
      fromPeriod: toPeriod(line.fromMonth),
      toPeriod: line.toMonth === "" ? null : toPeriod(line.toMonth),
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Reglas de la norma para el formulario
// ---------------------------------------------------------------------------------------------------------------

/** Indices que el regimen admite. */
export function allowedIndexTypes(regime: LeaseRegime): readonly LeaseIndexType[] {
  return LEASE_REGIME_RULES[regime].indexTypes;
}

/** Periodicidad que la norma fija para el regimen, o `null` si la elige el contrato. */
export function fixedAdjustMonths(regime: LeaseRegime): number | null {
  return LEASE_REGIME_RULES[regime].fixedAdjustEveryMonths;
}

/**
 * Al cambiar de regimen: si el indice actual ya no se admite pasa al primero que si; la periodicidad queda fijada
 * por la norma cuando existe. Sin indice no hay periodicidad.
 */
export function regimeDefaults(
  regime: LeaseRegime,
  current: { indexType: LeaseIndexType; adjustEveryMonths: string },
): { indexType: LeaseIndexType; adjustEveryMonths: string } {
  const allowed = allowedIndexTypes(regime);
  const indexType = allowed.includes(current.indexType)
    ? current.indexType
    : (allowed[0] ?? "none");
  if (indexType === "none") return { indexType, adjustEveryMonths: "" };
  const fixed = fixedAdjustMonths(regime);
  return {
    indexType,
    adjustEveryMonths: fixed !== null ? String(fixed) : current.adjustEveryMonths || "12",
  };
}

/** Al cambiar de indice: valores por defecto de la periodicidad y del desfase. */
export function indexDefaults(
  regime: LeaseRegime,
  indexType: LeaseIndexType,
  currentAdjust: string,
): { adjustEveryMonths: string; indexLagMonths: string; indexLagDays: string } {
  if (indexType === "none") return { adjustEveryMonths: "", indexLagMonths: "", indexLagDays: "" };
  const fixed = fixedAdjustMonths(regime);
  return {
    adjustEveryMonths: fixed !== null ? String(fixed) : currentAdjust || "12",
    indexLagMonths: indexType === "ipc" ? "2" : "",
    indexLagDays: indexType === "icl" ? "0" : "",
  };
}
