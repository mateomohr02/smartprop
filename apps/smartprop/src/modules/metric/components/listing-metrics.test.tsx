// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MetricsListingDtoSchema } from "@smartprop/shared";
import { uuid } from "@/test/metrics";
import { ListingMetrics } from "./listing-metrics";

const base = {
  range: {
    from: "2026-11-01",
    to: "2026-11-14",
    granularity: "day",
    timezone: "America/Argentina/Cordoba",
  },
  listingId: uuid(1),
  searchImpressions: 100,
  detailViews: 8,
  uniqueVisitors: 6,
  leads: 1,
  byChannel: [],
  byCampaign: [],
};

describe("D39 · ficha de la propiedad: vistas del detalle por origen", () => {
  it("con detailViewsSeriesBySource dibuja barras apiladas", () => {
    const metrics = MetricsListingDtoSchema.parse({
      ...base,
      detailViewsSeriesBySource: [
        {
          period: "2026-11-13",
          sources: [
            { source: "google", count: 5 },
            { source: "direct", count: 3 },
          ],
        },
      ],
    });
    render(<ListingMetrics metrics={metrics} />);
    expect(screen.getByRole("heading", { name: "Vistas del detalle por origen" })).toBeTruthy();
    expect(screen.getByTestId("stacked-chart")).toBeTruthy();
  });

  it("sin el campo (plan sin segmentación) no hay gráfico", () => {
    render(<ListingMetrics metrics={MetricsListingDtoSchema.parse(base)} />);
    expect(screen.queryByTestId("stacked-chart")).toBeNull();
  });
});
