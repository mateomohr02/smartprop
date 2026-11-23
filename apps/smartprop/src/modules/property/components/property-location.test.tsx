// @vitest-environment jsdom
import type { PropertyDto } from "@smartprop/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./lazy-property-map", () => ({
  LazyPropertyMap: (props: { lat: number; lng: number; label: string; tileUrl: string }) => (
    <div role="region" aria-label={props.label} data-lat={props.lat} data-lng={props.lng} />
  ),
}));

import { PropertyLocation } from "./property-detail";

const MAP = { tileUrl: "https://tiles.example.com/{z}/{x}/{y}.png", attribution: "© Tiles" };

const property = (geo: PropertyDto["geo"]) =>
  ({
    address: "San Martín 120",
    locality: { id: "l", name: "Crespo" },
    neighborhood: { id: "n", name: "Centro" },
    geo,
  }) as PropertyDto;

afterEach(cleanup);

describe("PropertyLocation", () => {
  it("con coordenadas muestra la seccion Ubicación con el mapa y la direccion", () => {
    render(<PropertyLocation property={property({ lat: -32.03, lng: -60.3 })} map={MAP} />);
    expect(screen.getByRole("heading", { name: "Ubicación" })).toBeTruthy();
    const map = screen.getByRole("region", { name: /ubicación exacta/i });
    expect(map.getAttribute("data-lat")).toBe("-32.03");
    expect(map.getAttribute("data-lng")).toBe("-60.3");
    expect(screen.getByText("San Martín 120, Centro, Crespo")).toBeTruthy();
    expect(screen.queryByText(/Sin ubicación en el mapa/)).toBeNull();
  });

  it("sin coordenadas muestra el aviso y no el mapa", () => {
    render(<PropertyLocation property={property(null)} map={MAP} />);
    expect(
      screen.getByText("Sin ubicación en el mapa. Cargala al editar la propiedad."),
    ).toBeTruthy();
    expect(screen.queryByTestId("property-map")).toBeNull();
    expect(screen.queryByRole("region", { name: /ubicación exacta/i })).toBeNull();
  });

  it("con coordenadas pero sin proveedor de teselas avisa que el mapa no esta disponible", () => {
    render(<PropertyLocation property={property({ lat: -32.03, lng: -60.3 })} map={null} />);
    expect(screen.getByText("El mapa no está disponible en este momento.")).toBeTruthy();
    expect(screen.queryByTestId("property-map")).toBeNull();
  });
});
