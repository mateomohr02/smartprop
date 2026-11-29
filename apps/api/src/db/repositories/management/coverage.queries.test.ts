import { MAX_MANAGEMENT_AMOUNT } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { coverageDeficitAlertData } from "./coverage.queries.js";

/**
 * `Alert.data` de la alerta `coverage_deficit` que levanta `raiseDeficit` (GM6-11): se valida con el mismo schema que el job diario
 * antes de ir al `jsonb`. Un faltante fuera de rango no se guarda.
 */
describe("coverageDeficitAlertData", () => {
  it("un faltante valido produce el dato de la alerta (solo monto y moneda)", () => {
    expect(coverageDeficitAlertData(150_000n, "ARS")).toEqual({
      deficitAmount: 150_000,
      currency: "ARS",
    });
    expect(coverageDeficitAlertData(1n, "USD")).toEqual({ deficitAmount: 1, currency: "USD" });
  });

  it("el tope exacto entra y un centavo mas no", () => {
    expect(coverageDeficitAlertData(BigInt(MAX_MANAGEMENT_AMOUNT), "ARS")).toEqual({
      deficitAmount: MAX_MANAGEMENT_AMOUNT,
      currency: "ARS",
    });
    expect(coverageDeficitAlertData(BigInt(MAX_MANAGEMENT_AMOUNT) + 1_000n, "ARS")).toBeNull();
  });

  it("un faltante que no es un monto representable se rechaza (nunca llega al jsonb)", () => {
    expect(coverageDeficitAlertData(10n ** 30n, "ARS")).toBeNull();
    expect(coverageDeficitAlertData(0n, "ARS")).toBeNull();
    expect(coverageDeficitAlertData(-5n, "ARS")).toBeNull();
  });
});
