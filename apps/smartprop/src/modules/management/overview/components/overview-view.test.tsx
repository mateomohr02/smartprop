// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  collectedPercent,
  isEmptyOverview,
  liveInstallments,
  visibleStatuses,
} from "../lib/overview";
import { coverageDto, emptyOverviewDto, overviewDto } from "../fixtures";
import { OverviewView } from "./overview-view";

const region = (name: string) => screen.getByRole("region", { name });

describe("G1 · resumen · cálculos de pantalla", () => {
  it("porcentaje cobrado: entero, acotado y 0 sin facturación", () => {
    expect(collectedPercent(412_050_000, 684_500_000)).toBe(60);
    expect(collectedPercent(5, 0)).toBe(0);
    expect(collectedPercent(120, 100)).toBe(100);
  });

  it("cuenta las cuotas vigentes sin las anuladas y lista solo los estados con cuotas", () => {
    const { byStatus } = overviewDto().installments;
    expect(liveInstallments(byStatus)).toBe(144);
    expect(visibleStatuses({ ...byStatus, partial: 0 }).map((s) => s.status)).toEqual([
      "draft",
      "issued",
      "paid",
    ]);
  });

  it("el vacío es sin contratos, cuotas, deuda ni saldos", () => {
    expect(isEmptyOverview(emptyOverviewDto())).toBe(true);
    expect(isEmptyOverview(overviewDto({ activeContracts: 1 }))).toBe(false);
  });
});

describe("G1 · resumen", () => {
  it("muestra indicadores, bloques por moneda y enlaces a donde se resuelve", async () => {
    const { container } = render(
      <OverviewView overview={overviewDto()} coverage={coverageDto()} />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Resumen de gestión" })).toBeTruthy();
    expect(screen.getByText("Al 13/11/2026 · cuotas de nov 2026")).toBeTruthy();
    expect(screen.getByText("148")).toBeTruthy();
    expect(screen.getByText("Sin contar 2 anuladas")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver las críticas" }).getAttribute("href")).toBe(
      "/panel/gestion/alertas?gravedad=critical",
    );

    const cuotas = region("Facturado y cobrado");
    expect(within(cuotas).getByText("Emitida")).toBeTruthy();
    // Una fila por moneda: nunca se suman pesos y dólares.
    const ars = within(cuotas).getByRole("group", { name: "Pesos (ARS)" });
    expect(within(ars).getByText("$ 6.845.000,00")).toBeTruthy();
    expect(within(ars).getByText("60 % cobrado")).toBeTruthy();
    expect(
      within(within(cuotas).getByRole("group", { name: "Dólares (USD)" })).getByText("US$ 890,00"),
    ).toBeTruthy();

    const mora = region("Deuda vencida");
    expect(within(mora).getByText("$ 1.915.300,00")).toBeTruthy();
    expect(within(mora).getByText("41 cuotas en 34 contratos")).toBeTruthy();
    expect(within(mora).getByRole("link", { name: "Ver el informe de morosidad" })).toBeTruthy();

    const liquidar = region("A liquidar a propietarios");
    expect(within(liquidar).getByText("$ 3.982.450,00")).toBeTruthy();
    expect(within(liquidar).getByText("57 propietarios")).toBeTruthy();

    const cobertura = region("Fondos de terceros");
    expect(within(cobertura).getByText("Cubiertos")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Configuración" }).getAttribute("href")).toBe(
      "/panel/gestion/configuracion",
    );
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("sin alertas críticas lo dice y ofrece ver todas", () => {
    render(<OverviewView overview={overviewDto({ criticalAlerts: 0 })} coverage={coverageDto()} />);
    expect(screen.getByText(/Ninguna abierta/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver todas las alertas" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ver las críticas" })).toBeNull();
  });

  it("con déficit de cobertura muestra cuánto falta", () => {
    render(<OverviewView overview={overviewDto()} coverage={coverageDto(5_000_000)} />);
    const cobertura = region("Fondos de terceros");
    expect(within(cobertura).getByText("Con déficit")).toBeTruthy();
    expect(within(cobertura).getByText(/Faltan \$ 50\.000,00/)).toBeTruthy();
  });

  it("si la cobertura no se pudo leer, avisa y el resto sigue", () => {
    render(<OverviewView overview={overviewDto()} coverage={null} />);
    expect(screen.getByText(/No pudimos leer la cobertura/)).toBeTruthy();
    expect(region("Deuda vencida")).toBeTruthy();
  });

  it("deuda y saldos vacíos se dicen en palabras", () => {
    render(
      <OverviewView
        overview={overviewDto({ overdue: [], toSettle: [] })}
        coverage={coverageDto()}
      />,
    );
    expect(screen.getByText("No hay deuda vencida.")).toBeTruthy();
    expect(screen.getByText("No hay saldos para liquidar.")).toBeTruthy();
  });

  it("sin nada cargado muestra el vacío con los dos primeros pasos", async () => {
    const { container } = render(
      <OverviewView overview={emptyOverviewDto()} coverage={{ currencies: [] }} />,
    );
    expect(screen.getByText("Todavía no hay nada para resumir")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar un contrato" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos/nuevo",
    );
    expect(screen.getByRole("link", { name: "Cargar una persona" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Deuda vencida" })).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });
});
