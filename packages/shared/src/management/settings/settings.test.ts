import { describe, expect, it } from "vitest";
import {
  MANAGEMENT_SEQUENCE_NAMES,
  MANAGEMENT_SETTINGS_DEFAULTS,
  MANAGEMENT_SETTINGS_LIMITS,
  ManagementSequenceNameSchema,
  ManagementSettingsDtoSchema,
  ManagementSettingsUpdateSchema,
  formatReceiptNumber,
} from "../../index.js";

describe("ManagementSettingsUpdateSchema", () => {
  it("válido: un campo, varios y los extremos de cada rango", () => {
    expect(ManagementSettingsUpdateSchema.safeParse({ agentsCanCollect: true }).success).toBe(true);
    expect(
      ManagementSettingsUpdateSchema.safeParse({
        receiptPointOfSale: 9999,
        unsettledOwnerAlertDays: 365,
        contractEndAlertDays: 1,
        adjustmentLeadDays: 90,
        alertDigestEnabled: false,
      }).success,
    ).toBe(true);
  });

  it("los mensajes de los días concuerdan en plural («deben ser», «no pueden superar»)", () => {
    const messages = (input: object): string[] => {
      const r = ManagementSettingsUpdateSchema.safeParse(input);
      return r.success ? [] : r.error.issues.map((i) => i.message);
    };
    expect(messages({ unsettledOwnerAlertDays: 0 })).toEqual([
      "Los días de aviso de liquidación pendiente deben ser al menos 1",
    ]);
    expect(messages({ contractEndAlertDays: 0 })).toEqual([
      "Los días de aviso de fin de contrato deben ser al menos 1",
    ]);
    expect(messages({ adjustmentLeadDays: 91 })).toEqual([
      "Los días de anticipación del ajuste no pueden superar 90",
    ]);
    expect(messages({ unsettledOwnerAlertDays: 1.5 })).toEqual([
      "Los días de aviso de liquidación pendiente deben ser un entero",
    ]);
    expect(messages({ unsettledOwnerAlertDays: "x" })).toEqual([
      "Los días de aviso de liquidación pendiente deben ser un número",
    ]);
  });

  it("inválido: vacío, fuera de rango, decimal y tipo equivocado (mensajes en español)", () => {
    const empty = ManagementSettingsUpdateSchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe("Indicá al menos un ajuste para modificar");
    }
    const pos0 = ManagementSettingsUpdateSchema.safeParse({ receiptPointOfSale: 0 });
    expect(pos0.success).toBe(false);
    if (!pos0.success) {
      expect(pos0.error.issues[0]?.message).toBe(
        "El punto de numeración de recibos debe ser al menos 1",
      );
    }
    expect(ManagementSettingsUpdateSchema.safeParse({ receiptPointOfSale: 10000 }).success).toBe(
      false,
    );
    expect(ManagementSettingsUpdateSchema.safeParse({ unsettledOwnerAlertDays: 366 }).success).toBe(
      false,
    );
    expect(ManagementSettingsUpdateSchema.safeParse({ contractEndAlertDays: 0 }).success).toBe(
      false,
    );
    expect(ManagementSettingsUpdateSchema.safeParse({ adjustmentLeadDays: 91 }).success).toBe(
      false,
    );
    expect(ManagementSettingsUpdateSchema.safeParse({ adjustmentLeadDays: 30.5 }).success).toBe(
      false,
    );
    expect(ManagementSettingsUpdateSchema.safeParse({ agentsCanCollect: "si" }).success).toBe(
      false,
    );
  });

  it("los días de última corrida no se aceptan del cliente (los escribe el job)", () => {
    const parsed = ManagementSettingsUpdateSchema.parse({
      alertDigestEnabled: true,
      alertsLastRunOn: "2026-04-08",
      tenantId: "x",
    });
    expect(parsed).toEqual({ alertDigestEnabled: true });
  });

  it("los valores por defecto están dentro de los rangos", () => {
    const d = MANAGEMENT_SETTINGS_DEFAULTS;
    expect(MANAGEMENT_SETTINGS_LIMITS.unsettledOwnerAlertDays.max).toBe(365);
    expect(d.unsettledOwnerAlertDays).toBe(40);
    expect(ManagementSettingsUpdateSchema.safeParse({ ...d }).success).toBe(true);
  });
});

describe("ManagementSettingsDtoSchema", () => {
  const dto = {
    ...MANAGEMENT_SETTINGS_DEFAULTS,
    alertsLastRunOn: null,
    adjustmentsLastRunOn: "2026-04-08",
  };

  it("válido; no deja pasar el tenantId", () => {
    expect(ManagementSettingsDtoSchema.safeParse(dto).success).toBe(true);
    expect(ManagementSettingsDtoSchema.parse({ ...dto, tenantId: "x" })).not.toHaveProperty(
      "tenantId",
    );
  });

  it("inválido: fecha inexistente o campo faltante", () => {
    expect(
      ManagementSettingsDtoSchema.safeParse({ ...dto, alertsLastRunOn: "2026-02-31" }).success,
    ).toBe(false);
    const { agentsCanCollect: _omit, ...rest } = dto;
    expect(ManagementSettingsDtoSchema.safeParse(rest).success).toBe(false);
  });
});

describe("numeraciones", () => {
  it("ManagementSequenceName: receipt, settlement y contract", () => {
    expect([...MANAGEMENT_SEQUENCE_NAMES]).toEqual(["receipt", "settlement", "contract"]);
    expect(ManagementSequenceNameSchema.safeParse("receipt").success).toBe(true);
    expect(ManagementSequenceNameSchema.safeParse("invoice").success).toBe(false);
  });

  it("formatReceiptNumber: R 0001-00000123; rechaza punto o número inválidos", () => {
    expect(formatReceiptNumber(1, 123)).toBe("R 0001-00000123");
    expect(formatReceiptNumber(9999, 99_999_999)).toBe("R 9999-99999999");
    expect(() => formatReceiptNumber(0, 1)).toThrow(RangeError);
    expect(() => formatReceiptNumber(10_000, 1)).toThrow(RangeError);
    expect(() => formatReceiptNumber(1, 0)).toThrow(RangeError);
    expect(() => formatReceiptNumber(1, 1.5)).toThrow(RangeError);
  });
});
