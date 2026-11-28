// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { seriousViolations } from "@/test/axe";
import { coverage, coverageCurrency, deficitCurrency } from "../transfer-fixtures";
import { CoverageView } from "./coverage-view";

/** Para `getByText`: el normalizador de Testing Library vuelve espacios comunes los espacios duros del importe. */
const ars = (amount: number) => formatMoney(amount, "ARS").replace(/\s/g, " ");

describe("G10 · cobertura de fondos de terceros", () => {
  it("muestra cajas de terceros, pasivos por cuenta, honorarios y lo retirable", () => {
    const { container } = render(
      <CoverageView coverage={coverage(coverageCurrency())} role="owner" />,
    );
    const region = within(screen.getByRole("region", { name: "Cobertura en ARS" }));
    expect(region.getByText("Cubierto")).toBeTruthy();
    expect(region.getByText("Banco terceros")).toBeTruthy();
    expect(region.getByText("Propietarios a pagar")).toBeTruthy();
    expect(region.getAllByText("Honorarios por retirar")).toHaveLength(2);
    expect(region.getByText("Depósitos en garantía")).toBeTruthy();
    expect(region.getByText("Proveedores a pagar")).toBeTruthy();
    const withdrawable = region.getByText("Podés retirar").parentElement!;
    expect(within(withdrawable).getByText(ars(380_500))).toBeTruthy();
    expect(container.querySelector(".stack-table")).toBeTruthy();
  });

  it("con déficit lo dice y explica que no se retira nada, tampoco honorarios", () => {
    render(<CoverageView coverage={coverage(deficitCurrency())} role="owner" />);
    const region = within(screen.getByRole("region", { name: "Cobertura en ARS" }));
    expect(region.getByText("Con déficit")).toBeTruthy();
    expect(region.getByText("Faltan fondos de terceros")).toBeTruthy();
    expect(region.getByText(/no se puede retirar nada, tampoco honorarios/)).toBeTruthy();
    const withdrawable = region.getByText("Podés retirar").parentElement!;
    expect(within(withdrawable).getByText(ars(0))).toBeTruthy();
  });

  it("una sección por moneda", () => {
    render(
      <CoverageView
        coverage={coverage(coverageCurrency(), coverageCurrency({ currency: "USD" }))}
        role="owner"
      />,
    );
    expect(screen.getByRole("region", { name: "Cobertura en ARS" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Cobertura en USD" })).toBeTruthy();
  });

  it("estado vacío sin fondos de terceros", () => {
    render(<CoverageView coverage={coverage()} role="admin" />);
    expect(screen.getByText("No hay fondos de terceros para cubrir")).toBeTruthy();
  });

  it("al administrador le aclara que el retiro es del dueño", () => {
    render(<CoverageView coverage={coverage(coverageCurrency())} role="admin" />);
    expect(screen.getByText("El retiro lo hace solo el dueño.")).toBeTruthy();
  });

  it("es accesible, con y sin déficit", async () => {
    const ok = render(<CoverageView coverage={coverage(coverageCurrency())} role="owner" />);
    expect(await seriousViolations(ok.container)).toEqual([]);
    ok.unmount();
    const bad = render(<CoverageView coverage={coverage(deficitCurrency())} role="owner" />);
    expect(await seriousViolations(bad.container)).toEqual([]);
  });
});
