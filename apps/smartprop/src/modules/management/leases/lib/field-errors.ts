/**
 * Nombre del campo de la API -> nombre del campo del formulario del alta guiada. Los textos del formulario (porcentajes con
 * coma, meses `AAAA-MM`) no son los del contrato de la API (basis points, periodos `AAAA-MM-01`), asi que el error por campo de
 * un 422 se vuelve a ubicar en el campo que la persona ve. `null` si ese campo no esta en el formulario.
 */
const DIRECT: Record<string, string> = {
  propertyId: "propertyId",
  lesseeId: "lesseeId",
  guarantorIds: "guarantorIds",
  guarantors: "guarantorIds",
  startDate: "startDate",
  endDate: "endDate",
  currency: "currency",
  baseRentAmount: "baseRent",
  dueDay: "dueDay",
  regime: "regime",
  indexType: "indexType",
  adjustEveryMonths: "adjustEveryMonths",
  indexLagMonths: "indexLagMonths",
  indexLagDays: "indexLagDays",
  notifyLesseeOfAdjustments: "notifyLessee",
  lateFeeDailyBp: "lateFeePercent",
  lateFeeDestination: "lateFeeDestination",
  adminFeeBp: "adminFeePercent",
  adminFeeBase: "adminFeeBase",
  depositAmount: "depositAmount",
};

const LINE_FIELDS: Record<string, string> = {
  kind: "kind",
  description: "description",
  amount: "amount",
  fromPeriod: "fromMonth",
  toPeriod: "toMonth",
};

export function formFieldOf(apiField: string): string | null {
  const direct = DIRECT[apiField];
  if (direct) return direct;
  // `guarantors.0.personId`
  if (/^guarantors\.\d+/.test(apiField)) return "guarantorIds";
  const line = /^lineTemplates\.(\d+)\.(\w+)$/.exec(apiField);
  if (line) {
    const field = LINE_FIELDS[line[2] ?? ""];
    return field ? `lineTemplates.${line[1]}.${field}` : null;
  }
  return null;
}
