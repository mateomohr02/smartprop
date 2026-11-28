import { z } from "zod";
import {
  ExpenseCategorySchema,
  ExpenseChargedToSchema,
  ExpenseStatusSchema,
} from "../../enums/management/expense.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { AmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";
import { EXPENSE_DESCRIPTION_MAX } from "./expense.schema.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de los gastos para el panel (D47). Lista blanca: sin `tenantId`, sin ids de asientos y sin la clave de
 * idempotencia. Los nombres se arman al leer, uniendo `Person` bajo RLS. Montos enteros en la unidad mínima de la
 * moneda del gasto; nunca decimales.
 */

/** Lo que le corresponde pagar a un titular de un gasto (`ExpenseOwnerShare`). */
export const ExpenseOwnerShareDtoSchema = z.object({
  id: z.uuid(),
  owner: PersonRefDtoSchema,
  amount: AmountSchema,
  /** Liquidación que la incluyó, o `null` si todavía no entró a ninguna. */
  settlementId: z.uuid().nullable(),
  voidedAt: UtcInstantSchema.nullable(),
});
export type ExpenseOwnerShareDto = z.infer<typeof ExpenseOwnerShareDtoSchema>;

/** Contrato de un gasto, resumido. */
export const ExpenseContractRefDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
});
export type ExpenseContractRefDto = z.infer<typeof ExpenseContractRefDtoSchema>;

/** Caja desde la que se pagó el gasto, resumida. */
export const ExpenseCashAccountRefDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
export type ExpenseCashAccountRefDto = z.infer<typeof ExpenseCashAccountRefDtoSchema>;

/**
 * Cargo de reintegro de un gasto a cargo del inquilino (L19-03, L15-15): la línea `charge` con `reimbursesExpenseId`
 * que se cobra en la próxima cuota del contrato. `periodMonth` es el mes de esa cuota.
 */
export const ExpenseReimbursementDtoSchema = z.object({
  templateId: z.uuid(),
  periodMonth: PeriodMonthSchema,
  amount: AmountSchema,
});
export type ExpenseReimbursementDto = z.infer<typeof ExpenseReimbursementDtoSchema>;

const ExpenseSummaryShape = z.object({
  id: z.uuid(),
  chargedTo: ExpenseChargedToSchema,
  category: ExpenseCategorySchema,
  description: z.string().min(1).max(EXPENSE_DESCRIPTION_MAX),
  amount: AmountSchema,
  currency: ManagementCurrencySchema,
  incurredOn: LocalDaySchema,
  status: ExpenseStatusSchema,
  property: LeasePropertyRefDtoSchema.nullable(),
  contract: ExpenseContractRefDtoSchema.nullable(),
  supplier: PersonRefDtoSchema.nullable(),
  paidOn: LocalDaySchema.nullable(),
  createdAt: UtcInstantSchema,
});

/** Fila de `GET /expenses`. */
export const ExpenseSummaryDtoSchema = ExpenseSummaryShape;
export type ExpenseSummaryDto = z.infer<typeof ExpenseSummaryDtoSchema>;

export const ExpenseListDtoSchema = paginatedSchema(ExpenseSummaryDtoSchema);
export type ExpenseListDto = z.infer<typeof ExpenseListDtoSchema>;

/**
 * `GET /expenses/:id`, `POST /expenses`, `POST /expenses/:id/pay` y `/void`. Las partes existen solo en un gasto
 * de propietario o de inquilino y suman exactamente el monto; la `reimbursement` solo en el de inquilino; la caja
 * y `paidOn` solo si el gasto se pagó (uno anulado después de pagarse los conserva).
 */
export const ExpenseDtoSchema = ExpenseSummaryShape.extend({
  paidCashAccount: ExpenseCashAccountRefDtoSchema.nullable(),
  shares: z.array(ExpenseOwnerShareDtoSchema),
  reimbursement: ExpenseReimbursementDtoSchema.nullable(),
  voidedAt: UtcInstantSchema.nullable(),
}).superRefine((v, ctx) => {
  const hasShares = v.chargedTo !== "agency";
  if (hasShares !== v.shares.length > 0) {
    ctx.addIssue({
      code: "custom",
      path: ["shares"],
      message: "Solo un gasto de propietario o de inquilino tiene partes por titular",
    });
  }
  if (hasShares && v.shares.reduce((sum, s) => sum + s.amount, 0) !== v.amount) {
    ctx.addIssue({
      code: "custom",
      path: ["shares"],
      message: "Las partes deben sumar el monto del gasto",
    });
  }
  if (v.reimbursement !== null && v.chargedTo !== "lessee") {
    ctx.addIssue({
      code: "custom",
      path: ["reimbursement"],
      message: "Solo un gasto a cargo del inquilino tiene cargo de reintegro",
    });
  }
  // Un gasto anulado después de pagarse conserva el pago; uno `registered` no lo tiene y uno `paid` sí.
  const paidShapeOk = (present: boolean) =>
    v.status === "paid" ? present : v.status === "registered" ? !present : true;
  if (!paidShapeOk(v.paidOn !== null)) {
    ctx.addIssue({
      code: "custom",
      path: ["paidOn"],
      message: "La fecha de pago corresponde a un gasto pagado",
    });
  }
  if (!paidShapeOk(v.paidCashAccount !== null)) {
    ctx.addIssue({
      code: "custom",
      path: ["paidCashAccount"],
      message: "La caja de pago corresponde a un gasto pagado",
    });
  }
});
export type ExpenseDto = z.infer<typeof ExpenseDtoSchema>;
