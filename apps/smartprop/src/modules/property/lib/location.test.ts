import type { LocationSearchResultDto } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { belongsToLocality, hasExactName, normalizeName, toComboboxItem } from "./location";

const result = (name: string, path: string[], extra: Partial<LocationSearchResultDto> = {}) =>
  ({
    id: "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e",
    kind: "neighborhood",
    name,
    path,
    reviewStatus: "approved",
    similarity: 0.9,
    ...extra,
  }) satisfies LocationSearchResultDto;

describe("location", () => {
  it("normaliza acentos, mayusculas y espacios", () => {
    expect(normalizeName("  Las  Acácias ")).toBe("las acacias");
    expect(hasExactName("las acacias", [{ name: "Las Acacias" }])).toBe(true);
    expect(hasExactName("Barrio Las Acacias", [{ name: "Las Acacias" }])).toBe(false);
  });

  it("la opcion muestra donde queda y el nombre viejo si coincidio por un alias", () => {
    const item = toComboboxItem(
      result("Centro", ["Centro", "Crespo", "Paraná", "Entre Ríos", "Argentina"], {
        matchedAlias: "Microcentro",
      }),
    );
    expect(item.label).toBe("Centro");
    expect(item.detail).toBe('antes "Microcentro" · Crespo · Paraná · Entre Ríos · Argentina');
  });

  const crespo = ["Crespo", "Paraná", "Entre Ríos", "Argentina"];

  it("un barrio es de la localidad si lo que sigue a su nombre es la ruta de la localidad", () => {
    const barrio = result("Centro", ["Centro", ...crespo]);
    expect(belongsToLocality(barrio, { name: "Crespo", path: crespo })).toBe(true);
    // Otra "Crespo" en otra provincia no se confunde.
    expect(
      belongsToLocality(barrio, {
        name: "Crespo",
        path: ["Crespo", "Otro", "Córdoba", "Argentina"],
      }),
    ).toBe(false);
  });

  it("con una localidad ya guardada (sin ruta) alcanza el nombre", () => {
    const barrio = result("Centro", ["Centro", ...crespo]);
    expect(belongsToLocality(barrio, { name: "Crespo", path: null })).toBe(true);
    expect(belongsToLocality(barrio, { name: "Oro Verde", path: null })).toBe(false);
  });
});
