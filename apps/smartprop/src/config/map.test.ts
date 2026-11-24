import { describe, expect, it } from "vitest";
import { parseMapEnv } from "./map";

describe("parseMapEnv", () => {
  it("sin origen no hay mapa", () => {
    expect(parseMapEnv({})).toBeNull();
  });

  it("usa ruta y atribucion por defecto como apps/site", () => {
    expect(parseMapEnv({ MAP_TILES_ORIGIN: "https://tiles.example.com/" })).toEqual({
      tileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
      origin: "https://tiles.example.com",
      attribution: "© OpenStreetMap contributors",
    });
  });

  it("descarta origenes inseguros o rutas sin placeholders", () => {
    expect(parseMapEnv({ MAP_TILES_ORIGIN: "http://tiles.example.com" })).toBeNull();
    expect(parseMapEnv({ MAP_TILES_ORIGIN: "https://u:p@tiles.example.com" })).toBeNull();
    expect(
      parseMapEnv({ MAP_TILES_ORIGIN: "https://tiles.example.com", MAP_TILES_PATH: "/a.png" }),
    ).toBeNull();
  });
});
