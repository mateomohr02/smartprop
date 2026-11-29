import { describe, expect, it, vi } from "vitest";
import { createLocalesReader, LIVE_TTL_MS, LOCALES_TTL_MS } from "./gone-gate";
import { createLocaleGate } from "./locale-gate";

const esOnly = { default: "es", enabled: ["es"] } as const;
const esPt = { default: "es", enabled: ["es", "pt"] } as const;

function setup(initial: typeof esPt | typeof esOnly | null) {
  let now = 1_000_000;
  let current: typeof esPt | typeof esOnly | null = initial;
  const locales = vi.fn(() => Promise.resolve(current));
  const reader = createLocalesReader({ locales, now: () => now });
  const isDisabled = createLocaleGate({ readLocales: reader });
  return {
    isDisabled,
    reader,
    locales,
    set: (value: typeof current) => (current = value),
    advance: (ms: number) => (now += ms),
  };
}

describe("compuerta de idiomas apagados", () => {
  it("el prefijo de un idioma no habilitado es 404, en cualquier ruta bajo ese prefijo", async () => {
    const { isDisabled } = setup(esOnly);
    for (const path of ["/pt", "/pt/imoveis", "/pt/venda/casa-x", "/en", "/en/sale/casa-x"]) {
      expect(await isDisabled(path), path).toBe(true);
    }
  });

  it("un idioma habilitado, el principal y las rutas sin prefijo de idioma no se tocan", async () => {
    const { isDisabled, locales } = setup(esPt);
    for (const path of [
      "/pt",
      "/pt/imoveis",
      "/es/venta/x",
      "/venta/casa-x",
      "/",
      "/ptx",
      "/_default",
    ]) {
      expect(await isDisabled(path), path).toBe(false);
    }
    // Lo que no tiene prefijo de idioma ni siquiera lee los idiomas.
    expect(locales).toHaveBeenCalledTimes(1);
  });

  it("falla abierto: sin idiomas (API caida) responde la pagina", async () => {
    const { isDisabled } = setup(null);
    expect(await isDisabled("/pt")).toBe(false);
  });

  it("se entera de un idioma apagado en LIVE_TTL_MS (no en los 60 s de la compuerta del 410) y de uno encendido igual", async () => {
    const { isDisabled, locales, set, advance } = setup(esPt);
    expect(await isDisabled("/pt")).toBe(false);
    set(esOnly);
    advance(LIVE_TTL_MS - 1);
    expect(await isDisabled("/pt")).toBe(false); // todavia vale lo leido
    advance(2);
    expect(await isDisabled("/pt")).toBe(true);
    set(esPt);
    advance(LIVE_TTL_MS + 1);
    expect(await isDisabled("/pt")).toBe(false);
    expect(locales).toHaveBeenCalledTimes(3);
  });

  it("pedidos simultaneos comparten UNA lectura de idiomas", async () => {
    const { isDisabled, locales } = setup(esOnly);
    await Promise.all(Array.from({ length: 20 }, () => isDisabled("/pt")));
    expect(locales).toHaveBeenCalledTimes(1);
  });
});

describe("lector de idiomas", () => {
  it("sin plazo propio vale LOCALES_TTL_MS; con uno mas corto se relee antes", async () => {
    const { reader, locales, advance } = setup(esPt);
    await reader();
    advance(LIVE_TTL_MS + 1);
    await reader();
    expect(locales).toHaveBeenCalledTimes(1);
    await reader(LIVE_TTL_MS);
    expect(locales).toHaveBeenCalledTimes(2);
    advance(LOCALES_TTL_MS + 1);
    await reader();
    expect(locales).toHaveBeenCalledTimes(3);
  });
});
