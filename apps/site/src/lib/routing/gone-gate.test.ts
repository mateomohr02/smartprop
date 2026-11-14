import { describe, expect, it, vi } from "vitest";
import {
  createGoneGate,
  GONE_TTL_MS,
  LIVE_TTL_MS,
  MAX_OTHER_ENTRIES,
  type ListingState,
} from "./gone-gate";

const esPt = { default: "es", enabled: ["es", "pt"] } as const;

function setup(
  options: { locales?: typeof esPt | null; states?: Record<string, ListingState> } = {},
) {
  let now = 1_000_000;
  const lookup = vi.fn((locale: string, slug: string) =>
    Promise.resolve<ListingState>(options.states?.[`${locale}/${slug}`] ?? "other"),
  );
  const locales = vi.fn(() =>
    Promise.resolve(options.locales === undefined ? esPt : options.locales),
  );
  const decide = createGoneGate({ lookup, locales, now: () => now });
  return { decide, lookup, locales, advance: (ms: number) => (now += ms) };
}

describe("compuerta del 410", () => {
  it("una publicacion cerrada devuelve el aviso en el idioma de la URL", async () => {
    const { decide } = setup({ states: { "es/casa-x": "gone", "pt/casa-x-pt": "gone" } });
    expect(await decide("/venta/casa-x")).toEqual({ noticePath: "/no-disponible" });
    expect(await decide("/pt/venda/casa-x-pt")).toEqual({ noticePath: "/pt/indisponivel" });
  });

  it("una publicacion viva o inexistente (404) no se toca", async () => {
    const { decide } = setup();
    expect(await decide("/venta/casa-viva")).toBeNull();
  });

  it("solo consulta rutas con forma de detalle y parametros validos: lo demas no llama a la API", async () => {
    const { decide, lookup, locales } = setup();
    for (const pathname of [
      "/",
      "/propiedades",
      "/pt/imoveis",
      "/api/revalidate",
      "/venda/casa-x", // operacion de otro idioma
      "/venta/Casa-X",
      "/venta/a%2Fb",
      "/venta/..",
      "/a/b/c",
      "/pt/venta/casa-x",
      "/en/sale/casa-x", // idioma no habilitado
    ]) {
      expect(await decide(pathname)).toBeNull();
    }
    expect(lookup).not.toHaveBeenCalled();
    // Las plausibles (`/venda/...`, `/pt/venta/...`) leen los idiomas UNA vez (cache de 60 s); ninguna consulta la publicacion.
    expect(locales).toHaveBeenCalledTimes(1);
  });

  it("una operacion desconocida en todos los idiomas no llama a la API de ninguna forma", async () => {
    const { decide, lookup, locales } = setup();
    expect(await decide("/no-existe/en-ningun-lado")).toBeNull();
    expect(await decide("/a/b")).toBeNull();
    expect(locales).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("falla abierto: sin idiomas (API caida) la pagina responde", async () => {
    const { decide, lookup } = setup({ locales: null });
    expect(await decide("/venta/casa-x")).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("recuerda el estado: una cerrada una hora, el resto unos segundos", async () => {
    const { decide, lookup, advance } = setup({ states: { "es/cerrada": "gone" } });
    await decide("/venta/cerrada");
    await decide("/venta/cerrada");
    await decide("/venta/viva");
    await decide("/venta/viva");
    expect(lookup).toHaveBeenCalledTimes(2);

    advance(LIVE_TTL_MS + 1);
    await decide("/venta/viva");
    expect(lookup).toHaveBeenCalledTimes(3);
    await decide("/venta/cerrada"); // sigue en cache
    expect(lookup).toHaveBeenCalledTimes(3);

    advance(GONE_TTL_MS);
    await decide("/venta/cerrada");
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it("un cierre reciente se ve en cuanto vence el recuerdo de 'viva'", async () => {
    const states: Record<string, ListingState> = {};
    const { decide, advance } = setup({ states });
    expect(await decide("/venta/casa-x")).toBeNull();
    states["es/casa-x"] = "gone";
    expect(await decide("/venta/casa-x")).toBeNull(); // aun recordada
    advance(LIVE_TTL_MS + 1);
    expect(await decide("/venta/casa-x")).toEqual({ noticePath: "/no-disponible" });
  });

  it("la cache esta acotada: un barrido de slugs no la agranda sin limite", async () => {
    const { decide, lookup } = setup();
    for (let i = 0; i < MAX_OTHER_ENTRIES + 50; i++) await decide(`/venta/slug-${String(i)}`);
    expect(lookup).toHaveBeenCalledTimes(MAX_OTHER_ENTRIES + 50);
    await decide("/venta/slug-0"); // ya fue desalojado: vuelve a consultar
    expect(lookup).toHaveBeenCalledTimes(MAX_OTHER_ENTRIES + 51);
  });

  it("pedidos simultaneos de la misma URL hacen UNA sola consulta a la API (en vuelo)", async () => {
    let release!: (state: ListingState) => void;
    const lookup = vi.fn(() => new Promise<ListingState>((resolve) => (release = resolve)));
    const decide = createGoneGate({
      lookup,
      locales: () => Promise.resolve(esPt),
      now: () => 1_000_000,
    });
    const all = Promise.all(Array.from({ length: 20 }, () => decide("/venta/casa-x")));
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
    release("gone");
    const results = await all;
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r?.noticePath === "/no-disponible")).toBe(true);
  });

  it("un barrido de slugs inexistentes NO desaloja a las cerradas (cache `gone` aparte)", async () => {
    const { decide, lookup } = setup({ states: { "es/cerrada": "gone" } });
    await decide("/venta/cerrada");
    for (let i = 0; i < MAX_OTHER_ENTRIES * 3; i++) await decide(`/venta/slug-${String(i)}`);
    const before = lookup.mock.calls.length;
    expect(await decide("/venta/cerrada")).toEqual({ noticePath: "/no-disponible" });
    expect(lookup.mock.calls.length).toBe(before); // sigue recordada
  });

  it("una consulta que falla no se queda en vuelo y falla abierto", async () => {
    const lookup = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue("gone");
    let now = 0;
    const decide = createGoneGate({ lookup, locales: () => Promise.resolve(esPt), now: () => now });
    expect(await decide("/venta/casa-x")).toBeNull();
    now += LIVE_TTL_MS + 1;
    expect(await decide("/venta/casa-x")).toEqual({ noticePath: "/no-disponible" });
  });
});
