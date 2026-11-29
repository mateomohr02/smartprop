// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { statementSection } from "@/test/management-cash";
import { StatementSections, statementHasActivity } from "./statement-sections";

/** `formatMoney` separa el simbolo con un espacio de no separacion. */
const text = (node: Node | null | undefined) => (node?.textContent ?? "").replaceAll(" ", " ");

describe("G11 · tabla de la cuenta corriente", () => {
  it("columnas fecha, concepto, debe, haber y saldo con la etiqueta de cada movimiento", async () => {
    const { container } = render(<StatementSections sections={[statementSection()]} />);
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent);
    expect(headers).toEqual(["Fecha", "Concepto", "Debe", "Haber", "Saldo"]);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const [issue, payment] = rows.map((row) => within(row));
    expect(issue!.getByText("10/11/2026")).toBeTruthy();
    expect(issue!.getByText("Cuota 01/2026")).toBeTruthy();
    const issueCells = within(rows[0]!).getAllByRole("cell");
    expect(issueCells.map(text)).toEqual(["Cuota 01/2026", "$ 450.000,00", "", "$ 450.000,00"]);
    const paymentCells = within(rows[1]!).getAllByRole("cell");
    expect(payment!.getByText("Cobro R 0001-00000123")).toBeTruthy();
    expect(paymentCells.map(text)).toEqual(["Cobro R 0001-00000123", "", "$ 450.000,00", "$ 0,00"]);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("saldo anterior, totales y saldo al cierre de la cuenta", () => {
    render(
      <StatementSections
        sections={[
          statementSection({
            openingBalance: 1_000,
            totalDebit: 5_000,
            totalCredit: 2_000,
            closingBalance: 4_000,
          }),
        ]}
      />,
    );
    const region = within(screen.getByRole("region", { name: "Deudores por alquileres" }));
    expect(text(region.getByText("Saldo anterior").nextSibling)).toBe("$ 10,00");
    expect(text(region.getByText("Saldo al cierre").nextSibling)).toBe("$ 40,00");
    expect(region.getByText("Contrato 7")).toBeTruthy();
  });

  it("los montos van formateados con la moneda de la cuenta (dólares)", () => {
    render(
      <StatementSections
        sections={[statementSection({ closingBalance: 12_300 }, { currency: "USD" })]}
      />,
    );
    expect(screen.getByText("US$ 123,00")).toBeTruthy();
  });

  it("una sección por cuenta (el propietario tiene dos)", () => {
    render(
      <StatementSections
        sections={[
          statementSection(
            {},
            { id: "00000000-0000-4000-8000-000000000181", name: "Propietarios a liquidar" },
          ),
          statementSection(
            {},
            { id: "00000000-0000-4000-8000-000000000182", name: "Rentas devengadas" },
          ),
        ]}
      />,
    );
    expect(screen.getAllByRole("region")).toHaveLength(2);
  });

  it("sin filas en el período lo dice, sin tabla", () => {
    render(<StatementSections sections={[statementSection({ lines: [] })]} />);
    expect(screen.getByText("Sin movimientos en este período.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("statementHasActivity: sin filas y en cero no hay actividad; un saldo sí cuenta", () => {
    const zero = statementSection({ lines: [], openingBalance: 0, closingBalance: 0 });
    expect(statementHasActivity([zero])).toBe(false);
    expect(statementHasActivity([{ ...zero, closingBalance: 5 }])).toBe(true);
    expect(statementHasActivity([statementSection()])).toBe(true);
    expect(statementHasActivity([])).toBe(false);
  });
});
