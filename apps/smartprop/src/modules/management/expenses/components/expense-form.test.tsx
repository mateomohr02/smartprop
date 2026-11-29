// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto } from "@/test/management-cash";
import { coverage, coverageCurrency } from "@/modules/management/cash/transfer-fixtures";
import { TODAY, expenseDto, leaseSummary, uuid } from "../fixtures";

import { ExpenseForm, type ExpenseFormProps } from "./expense-form";

afterEach(() => vi.clearAllMocks());

const own = cashAccountDto(1, { name: "Banco propio", custody: "own", balance: 9_000_000 });
const third = cashAccountDto(2, {
  name: "Banco terceros",
  custody: "third_party",
  balance: 9_000_000,
});
const thirdUsd = cashAccountDto(3, {
  name: "Terceros USD",
  custody: "third_party",
  currency: "USD",
});
const property = {
  propertyId: uuid(2),
  address: "San Martín 450, Paraná",
};
const supplier = { id: uuid(3), name: "Plomería Rojas", documentNumberMasked: "••••5678" };
const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(over: Partial<ExpenseFormProps> = {}) {
  const user = userEvent.setup();
  const createAction = vi.fn().mockResolvedValue({ ok: true, data: expenseDto() });
  const props: ExpenseFormProps = {
    accounts: [own, third, thirdUsd],
    today: TODAY,
    createAction: createAction as never,
    searchPropertiesAction: vi.fn().mockResolvedValue({ ok: true, data: [property] }) as never,
    searchSuppliersAction: vi.fn().mockResolvedValue({ ok: true, data: [supplier] }) as never,
    listLeasesAction: vi.fn().mockResolvedValue({ ok: true, data: [leaseSummary(1)] }) as never,
    ...over,
  };
  const view = render(<ExpenseForm {...props} />);
  return { user, view, props, createAction };
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  query: string,
  option: string,
) {
  await user.type(screen.getByRole("combobox", { name: new RegExp(`^${label}`) }), query);
  await user.click(await screen.findByRole("option", { name: new RegExp(option) }));
}

async function fillCommon(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Descripción"), "Arreglo de cañería");
  await user.type(screen.getByLabelText("Monto"), "85.000,50");
}

async function submit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Revisar y registrar" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Registrar gasto" }));
}

describe("G9 · alta de gasto", () => {
  it("es accesible y trae la fecha de hoy", async () => {
    const { view } = setup();
    expect((screen.getByLabelText("Fecha del gasto") as HTMLInputElement).value).toBe(TODAY);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("a cargo del propietario exige inmueble y proveedor", async () => {
    const { user, createAction } = setup();
    await fillCommon(user);
    await user.click(screen.getByRole("button", { name: "Revisar y registrar" }));
    expect(await screen.findByText("Elegí el inmueble.")).toBeTruthy();
    expect(screen.getByText("Elegí el proveedor.")).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();
  });

  it("a cargo del propietario: registra con inmueble y proveedor y una Idempotency-Key", async () => {
    const { user, createAction } = setup();
    await choose(user, "Inmueble", "San", "San Martín");
    await choose(user, "Proveedor", "Plo", "Plomería");
    await fillCommon(user);
    await submit(user);
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    const [body, key] = createAction.mock.calls[0]!;
    expect(body).toEqual({
      chargedTo: "owner",
      propertyId: property.propertyId,
      supplierId: supplier.id,
      category: "maintenance",
      description: "Arreglo de cañería",
      amount: 8_500_050,
      currency: "ARS",
      incurredOn: TODAY,
    });
    expect(typeof key).toBe("string");
    expect(await screen.findByText("Gasto registrado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el gasto" }).getAttribute("href")).toContain(
      "/panel/gestion/gastos/",
    );
  });

  describe("cobertura de terceros tras guardar (O-66)", () => {
    async function registerOwnerExpense(user: ReturnType<typeof userEvent.setup>) {
      await choose(user, "Inmueble", "San", "San Martín");
      await choose(user, "Proveedor", "Plo", "Plomería");
      await fillCommon(user);
      await submit(user);
    }

    it("avisa con el monto que falta si el gasto dejó la cobertura negativa", async () => {
      const readCoverageAction = vi.fn().mockResolvedValue({
        ok: true,
        data: coverage(
          coverageCurrency({ covered: false, deficit: 1_250_000, surplus: -1_250_000 }),
        ),
      });
      const { user } = setup({ readCoverageAction: readCoverageAction as never });
      await registerOwnerExpense(user);
      expect(await screen.findByText("Gasto registrado")).toBeTruthy();
      expect(
        await screen.findByText("Este gasto deja los fondos de terceros sin cobertura"),
      ).toBeTruthy();
      expect(screen.getByText(/Hoy faltan \$.12\.500,00 para cubrir/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Ver la cobertura" }).getAttribute("href")).toBe(
        "/panel/gestion/caja/cobertura",
      );
    });

    it("no avisa si la cobertura sigue en orden", async () => {
      const covered = vi.fn().mockResolvedValue({ ok: true, data: coverage(coverageCurrency()) });
      const { user } = setup({ readCoverageAction: covered as never });
      await registerOwnerExpense(user);
      expect(await screen.findByText("Gasto registrado")).toBeTruthy();
      await waitFor(() => expect(covered).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Este gasto deja los fondos de terceros sin cobertura")).toBeNull();
    });

    it("no avisa si no se pudo leer la cobertura", async () => {
      const broken = vi.fn().mockResolvedValue({ ok: false, kind: "server", statusCode: 500 });
      const { user } = setup({ readCoverageAction: broken as never });
      await registerOwnerExpense(user);
      expect(await screen.findByText("Gasto registrado")).toBeTruthy();
      await waitFor(() => expect(broken).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Este gasto deja los fondos de terceros sin cobertura")).toBeNull();
    });

    it("no consulta si el gasto se pagó en el acto", async () => {
      const deficit = vi.fn().mockResolvedValue({
        ok: true,
        data: coverage(coverageCurrency({ covered: false, deficit: 100 })),
      });
      const paid = vi.fn().mockResolvedValue({
        ok: true,
        data: expenseDto({
          status: "paid",
          paidOn: TODAY,
          paidCashAccount: { id: third.id, name: third.name },
        }),
      });
      const { user } = setup({ readCoverageAction: deficit as never, createAction: paid as never });
      await registerOwnerExpense(user);
      expect(await screen.findByText("Gasto registrado y pagado")).toBeTruthy();
      expect(deficit).not.toHaveBeenCalled();
    });
  });

  it("a cargo del inquilino exige el contrato, toma su moneda y no deja cambiarla", async () => {
    const lease = leaseSummary(1, { currency: "USD" });
    const { user, createAction } = setup({
      listLeasesAction: vi.fn().mockResolvedValue({ ok: true, data: [lease] }) as never,
    });
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "lessee");
    await choose(user, "Inmueble", "San", "San Martín");
    await choose(user, "Proveedor", "Plo", "Plomería");
    await fillCommon(user);
    await user.click(screen.getByRole("button", { name: "Revisar y registrar" }));
    expect(await screen.findByText("Elegí el contrato del inquilino.")).toBeTruthy();
    expect(createAction).not.toHaveBeenCalled();

    await user.selectOptions(await screen.findByLabelText("Contrato"), lease.id);
    const currency = screen.getByLabelText("Moneda") as HTMLSelectElement;
    await waitFor(() => expect(currency.value).toBe("USD"));
    expect(currency.disabled).toBe(true);
    await submit(user);
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    expect(createAction.mock.calls[0]![0]).toMatchObject({
      chargedTo: "lessee",
      contractId: lease.id,
      currency: "USD",
    });
  });

  it("a cargo de la inmobiliaria no pide inmueble ni proveedor ni contrato", async () => {
    const { user, createAction } = setup();
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "agency");
    expect(screen.queryByLabelText("Contrato")).toBeNull();
    await fillCommon(user);
    await submit(user);
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    const body = createAction.mock.calls[0]![0] as Record<string, unknown>;
    expect(body.chargedTo).toBe("agency");
    expect(body).not.toHaveProperty("propertyId");
    expect(body).not.toHaveProperty("supplierId");
    expect(body).not.toHaveProperty("payNow");
  });

  it("pagarlo ahora de la inmobiliaria ofrece solo cajas propias de su moneda", async () => {
    const { user, createAction } = setup();
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "agency");
    await fillCommon(user);
    await user.click(screen.getByLabelText(/Pagarlo ahora/));
    const select = await screen.findByLabelText("Caja de la que sale");
    const names = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(names.some((n) => n.includes("Banco propio"))).toBe(true);
    expect(names.some((n) => n.includes("Banco terceros"))).toBe(false);
    expect(names.some((n) => n.includes("Terceros USD"))).toBe(false);
    await user.selectOptions(select, own.id);
    await submit(user);
    await waitFor(() => expect(createAction).toHaveBeenCalledTimes(1));
    expect(createAction.mock.calls[0]![0]).toMatchObject({
      payNow: { cashAccountId: own.id, paidOn: TODAY },
    });
  });

  it("pagarlo ahora de un propietario ofrece solo cajas de terceros", async () => {
    const { user } = setup();
    await user.click(screen.getByLabelText(/Pagarlo ahora/));
    const select = await screen.findByLabelText("Caja de la que sale");
    const names = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(names.some((n) => n.includes("Banco terceros"))).toBe(true);
    expect(names.some((n) => n.includes("Banco propio"))).toBe(false);
  });

  it("sin caja del tipo que exige el gasto avisa y no deja elegir", async () => {
    const { user } = setup({ accounts: [own] });
    await user.click(screen.getByLabelText(/Pagarlo ahora/));
    expect(await screen.findByText(/No hay una caja activa de esta moneda/)).toBeTruthy();
  });

  it("si no se pudieron leer las cajas avisa que se paga después", async () => {
    const { user } = setup({ accounts: null });
    await user.click(screen.getByLabelText(/Pagarlo ahora/));
    expect(await screen.findByText(/No pudimos leer las cajas/)).toBeTruthy();
  });

  it("un EXPENSE_CUSTODY_MISMATCH de la API se muestra en la caja", async () => {
    const create = vi
      .fn()
      .mockResolvedValue(failure({ code: "EXPENSE_CUSTODY_MISMATCH", kind: "validation" }));
    const { user } = setup({ createAction: create as never });
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "agency");
    await fillCommon(user);
    await user.click(screen.getByLabelText(/Pagarlo ahora/));
    await user.selectOptions(await screen.findByLabelText("Caja de la que sale"), own.id);
    await submit(user);
    expect(await screen.findByText(/no corresponde a este gasto/)).toBeTruthy();
  });

  it("un corte de red conserva la clave: reintentar no duplica el gasto", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(failure({ kind: "unavailable", statusCode: 503 }))
      .mockResolvedValueOnce({ ok: true, data: expenseDto() });
    const { user } = setup({ createAction: create as never });
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "agency");
    await fillCommon(user);
    await submit(user);
    expect(await screen.findByText(/Podés reintentar/)).toBeTruthy();
    await submit(user);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]![1]).toBe(create.mock.calls[0]![1]);
  });

  it("registrar otro gasto vuelve al formulario vacío", async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "agency");
    await fillCommon(user);
    await submit(user);
    await user.click(await screen.findByRole("button", { name: "Registrar otro gasto" }));
    expect((screen.getByLabelText("Descripción") as HTMLInputElement).value).toBe("");
  });

  it("un gasto sin contratos para el inquilino avisa", async () => {
    const { user } = setup({
      listLeasesAction: vi.fn().mockResolvedValue({ ok: true, data: [] }) as never,
    });
    await user.selectOptions(screen.getByLabelText("¿A cargo de quién es?"), "lessee");
    await choose(user, "Inmueble", "San", "San Martín");
    expect(await screen.findByText(/no tiene contratos/)).toBeTruthy();
  });
});
