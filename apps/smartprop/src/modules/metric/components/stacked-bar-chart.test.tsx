// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { METRIC_SOURCES } from "@smartprop/shared";
import { overview } from "@/test/metrics";
import { seriousViolations } from "@/test/axe";
import { SOURCE_COLORS, SOURCE_LABELS, stackedData } from "../lib/source-chart";
import { StackedBarChart } from "./stacked-bar-chart";
import { VisitsChart } from "./visits-chart";

const series = [
  {
    period: "2026-11-12",
    sources: [
      { source: "google" as const, count: 7 },
      { source: "instagram" as const, count: 5 },
    ],
  },
  { period: "2026-11-13", sources: [{ source: "direct" as const, count: 3 }] },
  { period: "2026-11-14", sources: [] },
];

describe("D39 · barras apiladas por origen", () => {
  it("cada origen tiene texto en español y un color propio y estable", () => {
    expect(SOURCE_LABELS).toMatchObject({
      instagram: "Instagram",
      tiktok: "TikTok",
      facebook: "Facebook",
      google: "Google",
      whatsapp: "WhatsApp",
      email: "Email",
      other_utm: "Otras con UTM",
      direct: "Directo",
      unattributed: "Sin atribución",
      other: "Otras",
    });
    const colors = METRIC_SOURCES.map((s) => SOURCE_COLORS[s]);
    expect(new Set(colors).size).toBe(METRIC_SOURCES.length);
  });

  it("apila siempre en el mismo orden y calcula totales, sin depender del orden de la API", () => {
    const data = stackedData(series, "day", "sin visitas", "en total");
    expect(data.sources).toEqual(["instagram", "google", "direct"]);
    expect(data.bars[0]!.segments.map((s) => s.source)).toEqual(["instagram", "google"]);
    expect(data.bars[0]!.total).toBe(12);
    expect(data.bars[0]!.description).toBe("12/11: 12 en total. Instagram 5, Google 7");
    expect(data.bars[2]!.description).toBe("14/11: 0 en total. sin visitas");
    expect(data.max).toBe(12);
    expect(data.total).toBe(15);
  });

  it("dibuja leyenda, una columna por barra con su desglose y la tabla alternativa", () => {
    const view = render(
      <StackedBarChart
        series={series}
        granularity="day"
        summary="Visitas: 15 entre 12/11/2026 y 14/11/2026."
        periodHeader="Período"
      />,
    );
    const legend = screen.getByRole("list", { name: "Origen de las visitas" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Instagram", "Google", "Directo"]);
    const bars = screen.getAllByRole("img");
    expect(bars).toHaveLength(3);
    expect(bars[0]!.getAttribute("aria-label")).toBe("12/11: 12 en total. Instagram 5, Google 7");
    expect(bars[0]!.getAttribute("tabindex")).toBe("0");
    // Tooltip con desglose y total.
    expect(within(bars[0]!).getByText("Total").parentElement?.textContent).toContain("12");
    // Tabla: una columna por origen y el total.
    const table = screen.getByRole("table", { hidden: true });
    expect(
      within(table)
        .getAllByRole("columnheader", { hidden: true })
        .map((h) => h.textContent),
    ).toEqual(["Período", "Instagram", "Google", "Directo", "Total"]);
    expect(view.container.querySelectorAll('[data-source="google"]')).toHaveLength(1);
  });

  it("sin accesibilidad grave", async () => {
    const view = render(
      <StackedBarChart
        series={series}
        granularity="day"
        summary="Visitas"
        periodHeader="Período"
      />,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("D39 · Inicio y Métricas usan las barras apiladas solo si la API manda la serie", () => {
  it("con seriesBySource: barras apiladas", () => {
    render(<VisitsChart overview={overview({ seriesBySource: series })} />);
    expect(screen.getByTestId("stacked-chart")).toBeTruthy();
    expect(screen.queryByTestId("bar-chart")).toBeNull();
  });

  it("sin el campo (plan sin segmentación o API anterior): barra simple como antes", () => {
    render(<VisitsChart overview={overview()} />);
    expect(screen.getByTestId("bar-chart")).toBeTruthy();
    expect(screen.queryByTestId("stacked-chart")).toBeNull();
  });
});
