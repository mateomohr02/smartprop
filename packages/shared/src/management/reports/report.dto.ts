import { z } from "zod";
import { LeaseIndexTypeSchema } from "../../enums/management/lease.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { LocalDaySchema } from "../common/local-day.js";
import { ADMIN_FEE_BP_MAX } from "../leases/lease-rules.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";
import { ShareBpSchema } from "../money/split.js";
import { csvAmountCell, type CsvColumn } from "./csv.js";

/**
 * DTOs de los reportes de morosidad y de contratos vigentes (I14, FUN-31). Lista blanca: sin `tenantId`. Los
 * nombres se arman al leer, uniendo `Person` bajo RLS. Los importes son enteros en la unidad mínima, siempre por
 * moneda (no se suman monedas distintas). El mismo reporte en CSV usa las columnas de abajo con `csvSafeCell`.
 */

// ---------------------------------------------------------------------------------------------------------------
// Morosidad
// ---------------------------------------------------------------------------------------------------------------

/** Un contrato con deuda vencida. `totalDue = capitalOverdue + lateFeeAccrued`; todo coincide con el libro. */
export const DelinquencyRowDtoSchema = z
  .object({
    contractId: z.uuid(),
    contractNumber: z.number().int().min(1),
    property: LeasePropertyRefDtoSchema,
    lessee: PersonRefDtoSchema,
    currency: ManagementCurrencySchema,
    /** Vencimiento de la cuota impaga más vieja. */
    oldestDueDate: LocalDaySchema,
    /** Días de atraso de esa cuota a la fecha del reporte (≥ 1). */
    daysOverdue: z.number().int().min(1),
    overdueInstallments: z.number().int().min(1),
    /** Capital vencido e impago. */
    capitalOverdue: AmountSchema,
    /** Punitorios devengados a la fecha del reporte. */
    lateFeeAccrued: NonNegativeAmountSchema,
    totalDue: AmountSchema,
    /** Último cobro del contrato; `null` si nunca cobró. */
    lastPaymentOn: LocalDaySchema.nullable(),
  })
  .refine((v) => v.totalDue === v.capitalOverdue + v.lateFeeAccrued, {
    error: "El total adeudado debe ser el capital más los punitorios",
    path: ["totalDue"],
  });
export type DelinquencyRowDto = z.infer<typeof DelinquencyRowDtoSchema>;

/** Totales de la morosidad en una moneda, de **todo** el conjunto filtrado (no solo de la página). */
export const DelinquencyTotalsDtoSchema = z
  .object({
    currency: ManagementCurrencySchema,
    contracts: z.number().int().min(0),
    capitalOverdue: NonNegativeAmountSchema,
    lateFeeAccrued: NonNegativeAmountSchema,
    totalDue: NonNegativeAmountSchema,
  })
  .refine((v) => v.totalDue === v.capitalOverdue + v.lateFeeAccrued, {
    error: "El total adeudado debe ser el capital más los punitorios",
    path: ["totalDue"],
  });
export type DelinquencyTotalsDto = z.infer<typeof DelinquencyTotalsDtoSchema>;

/** `GET /reports/delinquency?...&format=json`. */
export const DelinquencyReportDtoSchema = paginatedSchema(DelinquencyRowDtoSchema).extend({
  asOf: LocalDaySchema,
  minDays: z.number().int().min(0),
  currency: ManagementCurrencySchema.nullable(),
  totals: z.array(DelinquencyTotalsDtoSchema),
});
export type DelinquencyReportDto = z.infer<typeof DelinquencyReportDtoSchema>;

/** Columnas del CSV de morosidad (importes decimales con dos decimales; nombres y direcciones neutralizados). */
export const DELINQUENCY_CSV_COLUMNS: readonly CsvColumn<DelinquencyRowDto>[] = [
  { header: "contrato", cell: (r) => r.contractNumber },
  { header: "inmueble", cell: (r) => r.property.address },
  { header: "inquilino", cell: (r) => r.lessee.name },
  { header: "moneda", cell: (r) => r.currency },
  { header: "vencimiento_mas_antiguo", cell: (r) => r.oldestDueDate },
  { header: "dias_de_atraso", cell: (r) => r.daysOverdue },
  { header: "cuotas_vencidas", cell: (r) => r.overdueInstallments },
  { header: "capital", cell: (r) => csvAmountCell(r.capitalOverdue) },
  { header: "punitorios", cell: (r) => csvAmountCell(r.lateFeeAccrued) },
  { header: "total", cell: (r) => csvAmountCell(r.totalDue) },
  { header: "ultimo_cobro", cell: (r) => r.lastPaymentOn },
];

// ---------------------------------------------------------------------------------------------------------------
// Contratos vigentes
// ---------------------------------------------------------------------------------------------------------------

/** Un titular del inmueble de un contrato vigente, con su porcentaje. */
export const ActiveContractOwnerDtoSchema = z.object({
  person: PersonRefDtoSchema,
  shareBp: ShareBpSchema,
});
export type ActiveContractOwnerDto = z.infer<typeof ActiveContractOwnerDtoSchema>;

/** Un contrato vigente (`status = active`). */
export const ActiveContractRowDtoSchema = z.object({
  contractId: z.uuid(),
  contractNumber: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  owners: z.array(ActiveContractOwnerDtoSchema),
  startDate: LocalDaySchema,
  endDate: LocalDaySchema,
  currency: ManagementCurrencySchema,
  currentRentAmount: AmountSchema,
  indexType: LeaseIndexTypeSchema,
  /** Honorarios del contrato en basis points. */
  adminFeeBp: z.number().int().min(0).max(ADMIN_FEE_BP_MAX),
});
export type ActiveContractRowDto = z.infer<typeof ActiveContractRowDtoSchema>;

/** Totales de los contratos vigentes en una moneda: cantidad y alquiler mensual vigente. */
export const ActiveContractsTotalsDtoSchema = z.object({
  currency: ManagementCurrencySchema,
  contracts: z.number().int().min(0),
  currentRentTotal: NonNegativeAmountSchema,
});
export type ActiveContractsTotalsDto = z.infer<typeof ActiveContractsTotalsDtoSchema>;

/** `GET /reports/active-contracts?currency&format=json`. */
export const ActiveContractsReportDtoSchema = z
  .object({
    asOf: LocalDaySchema,
    currency: ManagementCurrencySchema.nullable(),
    rows: z.array(ActiveContractRowDtoSchema),
    totals: z.array(ActiveContractsTotalsDtoSchema),
  })
  .superRefine((v, ctx) => {
    for (const t of v.totals) {
      const rows = v.rows.filter((r) => r.currency === t.currency);
      const rent = rows.reduce((sum, r) => sum + r.currentRentAmount, 0);
      if (rows.length !== t.contracts || rent !== t.currentRentTotal) {
        ctx.addIssue({
          code: "custom",
          path: ["totals"],
          message: `Los totales en ${t.currency} deben salir de las filas`,
        });
      }
    }
  });
export type ActiveContractsReportDto = z.infer<typeof ActiveContractsReportDtoSchema>;

/** Columnas del CSV de contratos vigentes. Los titulares van como «Nombre (60 %)» separados por « / ». */
export const ACTIVE_CONTRACTS_CSV_COLUMNS: readonly CsvColumn<ActiveContractRowDto>[] = [
  { header: "contrato", cell: (r) => r.contractNumber },
  { header: "inmueble", cell: (r) => r.property.address },
  { header: "inquilino", cell: (r) => r.lessee.name },
  {
    header: "propietarios",
    cell: (r) => r.owners.map((o) => `${o.person.name} (${o.shareBp / 100} %)`).join(" / "),
  },
  { header: "inicio", cell: (r) => r.startDate },
  { header: "fin", cell: (r) => r.endDate },
  { header: "moneda", cell: (r) => r.currency },
  { header: "alquiler_vigente", cell: (r) => csvAmountCell(r.currentRentAmount) },
  { header: "indice", cell: (r) => r.indexType },
  { header: "honorarios_pct", cell: (r) => r.adminFeeBp / 100 },
];
