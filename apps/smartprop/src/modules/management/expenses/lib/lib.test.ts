import { describe, expect, it } from "vitest";
import { cashAccountDto } from "@/test/management-cash";
import { TODAY, uuid } from "../fixtures";
import {
  accountsForExpense,
  evaluateExpenseForm,
  toExpenseBody,
  type ExpenseFormValues,
} from "./expense-form";
import { apiExpenseQuery, expenseListHref, parseExpenseSearch } from "./list-query";

const own = cashAccountDto(1, { custody: "own" });
const third = cashAccountDto(2, { custody: "third_party" });
const thirdUsd = cashAccountDto(3, { custody: "third_party", currency: "USD" });
const inactive = cashAccountDto(4, { custody: "third_party", isActive: false });
const accounts = [own, third, thirdUsd, inactive];

const base: ExpenseFormValues = {
  chargedTo: "owner",
  propertyId: uuid(2),
  contractId: "",
  supplierId: uuid(3),
  category: "repair",
  description: "Arreglo de cañería",
  amount: "85.000,50",
  currency: "ARS",
  incurredOn: TODAY,
  payNow: false,
  cashAccountId: "",
  paidOn: TODAY,
};
const context = { accounts, today: TODAY };
const fields = (values: ExpenseFormValues) =>
  evaluateExpenseForm(values, context).map((issue) => issue.field);

describe("accountsForExpense (SEC-40)", () => {
  it("propietario e inquilino pagan con cajas de terceros; la inmobiliaria, con propias", () => {
    expect(accountsForExpense(accounts, "owner", "ARS").map((a) => a.id)).toEqual([third.id]);
    expect(accountsForExpense(accounts, "lessee", "ARS").map((a) => a.id)).toEqual([third.id]);
    expect(accountsForExpense(accounts, "agency", "ARS").map((a) => a.id)).toEqual([own.id]);
  });

  it("solo cajas activas y de la moneda del gasto; sin lectura de cajas, ninguna", () => {
    expect(accountsForExpense(accounts, "owner", "USD").map((a) => a.id)).toEqual([thirdUsd.id]);
    expect(accountsForExpense(null, "owner", "ARS")).toEqual([]);
  });
});

describe("evaluateExpenseForm", () => {
  it("un gasto válido del propietario no tiene errores", () => {
    expect(fields(base)).toEqual([]);
  });

  it("propietario e inquilino exigen inmueble y proveedor; el inquilino, además, el contrato", () => {
    expect(fields({ ...base, propertyId: "", supplierId: "" })).toEqual([
      "propertyId",
      "supplierId",
    ]);
    expect(fields({ ...base, chargedTo: "lessee" })).toEqual(["contractId"]);
    expect(fields({ ...base, chargedTo: "lessee", contractId: uuid(21) })).toEqual([]);
  });

  it("la inmobiliaria no exige nada más", () => {
    expect(fields({ ...base, chargedTo: "agency", propertyId: "", supplierId: "" })).toEqual([]);
  });

  it("valida descripción, monto y fechas", () => {
    expect(fields({ ...base, description: "  " })).toEqual(["description"]);
    expect(fields({ ...base, description: "x".repeat(121) })).toEqual(["description"]);
    expect(fields({ ...base, amount: "" })).toEqual(["amount"]);
    expect(fields({ ...base, amount: "0" })).toEqual(["amount"]);
    expect(fields({ ...base, incurredOn: "2026-11-21" })).toEqual(["incurredOn"]);
    expect(fields({ ...base, incurredOn: "" })).toEqual(["incurredOn"]);
  });

  it("pagarlo ahora exige una caja de la custodia y la moneda del gasto", () => {
    const pay = { ...base, payNow: true };
    expect(fields(pay)).toEqual(["cashAccountId"]);
    expect(fields({ ...pay, cashAccountId: third.id })).toEqual([]);
    // Caja propia para un gasto de propietarios: EXPENSE_CUSTODY_MISMATCH.
    expect(fields({ ...pay, cashAccountId: own.id })).toEqual(["cashAccountId"]);
    // Caja en otra moneda: CURRENCY_MISMATCH.
    expect(fields({ ...pay, cashAccountId: thirdUsd.id })).toEqual(["cashAccountId"]);
    expect(fields({ ...pay, cashAccountId: third.id, paidOn: "2026-12-01" })).toEqual(["paidOn"]);
    expect(
      fields({
        ...pay,
        chargedTo: "agency",
        propertyId: "",
        supplierId: "",
        cashAccountId: own.id,
      }),
    ).toEqual([]);
  });
});

describe("toExpenseBody", () => {
  it("arma el cuerpo en centavos sin campos vacíos", () => {
    expect(toExpenseBody(base)).toEqual({
      chargedTo: "owner",
      propertyId: uuid(2),
      supplierId: uuid(3),
      category: "repair",
      description: "Arreglo de cañería",
      amount: 8_500_050,
      currency: "ARS",
      incurredOn: TODAY,
    });
  });

  it("con pago inmediato lleva la caja y el día del pago", () => {
    const body = toExpenseBody({ ...base, payNow: true, cashAccountId: third.id });
    expect(body?.payNow).toEqual({ cashAccountId: third.id, paidOn: TODAY });
  });

  it("la inmobiliaria nunca lleva contrato", () => {
    const body = toExpenseBody({
      ...base,
      chargedTo: "agency",
      contractId: uuid(21),
      propertyId: "",
    });
    expect(body).not.toHaveProperty("contractId");
  });

  it("devuelve null si el contrato no cierra (inquilino sin contrato)", () => {
    expect(toExpenseBody({ ...base, chargedTo: "lessee" })).toBeNull();
    expect(toExpenseBody({ ...base, amount: "x" })).toBeNull();
  });
});

describe("filtros de la lista de gastos", () => {
  it("la URL es entrada no confiable: valores inválidos se ignoran", () => {
    expect(parseExpenseSearch({ estado: "otro", inmueble: "x", pagina: "-3" })).toEqual({
      filters: { status: "", propertyId: "", supplierId: "", contractId: "" },
      page: 1,
    });
    expect(parseExpenseSearch({ estado: "paid", proveedor: uuid(3), pagina: "2" })).toEqual({
      filters: { status: "paid", propertyId: "", supplierId: uuid(3), contractId: "" },
      page: 2,
    });
  });

  it("arma la query de la API y el enlace del panel", () => {
    const filters = {
      status: "registered" as const,
      propertyId: uuid(2),
      supplierId: "",
      contractId: "",
    };
    expect(apiExpenseQuery(filters, 3)).toBe(`?propertyId=${uuid(2)}&status=registered&page=3`);
    expect(expenseListHref(filters, 3)).toBe(
      `/panel/gestion/gastos?estado=registered&inmueble=${uuid(2)}&pagina=3`,
    );
    expect(expenseListHref({})).toBe("/panel/gestion/gastos");
  });
});
