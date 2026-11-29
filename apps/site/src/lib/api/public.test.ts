import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const LISTINGS = `tenant:${TENANT}:listings`;
const SITE = `tenant:${TENANT}:site`;

/**
 * Simulador de la cache de datos de Next con la semantica que importa aca (verificada en
 * `next/dist/server/lib/incremental-cache/tags-manifest.external.js`):
 *  - una entrada se ESCRIBE con la marca de tiempo del momento en que termina de cargarse (no de cuando empezo);
 *  - `revalidateTag(tag)` anota el instante T del tag;
 *  - una entrada esta vencida si alguno de sus tags tiene un T POSTERIOR a su marca; una escrita despues de T es fresca.
 */
const clock = { now: 0 };
const tick = (): number => (clock.now += 1);
const manifest = new Map<string, number>();
const entries = new Map<string, { value: unknown; writtenAt: number; tags: string[] }>();
let probeFailure = false;

function fakeUnstableCache<T>(
  load: () => Promise<T>,
  keyParts: readonly string[],
  options: { tags: string[] },
): () => Promise<T> {
  return async () => {
    if (probeFailure && keyParts[0] === "isr-epoch") throw new Error("cache caida");
    const key = keyParts.join("|");
    const hit = entries.get(key);
    if (hit && !hit.tags.some((tag) => (manifest.get(tag) ?? 0) > hit.writtenAt)) {
      return hit.value as T;
    }
    const value = await load();
    entries.set(key, { value, writtenAt: tick(), tags: options.tags });
    return value;
  };
}
const revalidateTag = (tag: string): void => {
  manifest.set(tag, tick());
};

vi.mock("next/cache", () => ({ unstable_cache: fakeUnstableCache }));
// Un "render" = un bloque `renderScope`: dentro de el, `cache` memoiza como `React.cache` por pedido.
let scope: Map<unknown, unknown> | null = null;
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cache:
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      if (!scope) return fn(...args);
      if (!scope.has(fn)) scope.set(fn, fn(...args));
      return scope.get(fn) as R;
    },
}));
vi.mock("@/config/env", () => ({ getServerEnv: () => ({ TENANT_ID: TENANT }) }));
vi.mock("./client", () => ({ apiFetch: vi.fn() }));

import { cachedApiCall, epochOf } from "./public";

async function renderScope<T>(run: () => Promise<T>): Promise<T> {
  const previous = scope;
  scope = new Map();
  try {
    return await run();
  } finally {
    scope = previous;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  clock.now = 0;
  manifest.clear();
  entries.clear();
  probeFailure = false;
});

describe("carrera entre un render en curso y `revalidateTag` (datos)", () => {
  it("CONTROL: con `unstable_cache` a secas, una lectura que empezo antes de la invalidacion y termina despues queda como fresca", async () => {
    const stale = deferred<string>();
    let apiCalls = 0;
    const read = (loader: () => Promise<string>) =>
      fakeUnstableCache(loader, ["listado"], { tags: [LISTINGS] })();

    const inFlight = read(() => {
      apiCalls += 1;
      return stale.promise; // la API contesto con los datos de ANTES del cambio
    });
    revalidateTag(LISTINGS); // se publica y se invalida con el render todavia en curso
    stale.resolve("lista vieja");
    await inFlight;

    // Una visita posterior a la invalidacion recibe la lista vieja, y la API no se vuelve a consultar.
    expect(await read(() => Promise.resolve("lista nueva"))).toBe("lista vieja");
    expect(apiCalls).toBe(1);
  });

  it("con `cachedApiCall`, la visita posterior a la invalidacion lee los datos nuevos aunque el render viejo termine despues", async () => {
    const stale = deferred<string>();
    const loader = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValue("lista nueva");
    const read = cachedApiCall(["listado"], [LISTINGS], loader);

    const inFlight = renderScope(read);
    await Promise.resolve();
    revalidateTag(LISTINGS);
    stale.resolve("lista vieja");
    expect(await inFlight).toBe("lista vieja"); // el render en curso responde con lo que leyo

    expect(await renderScope(read)).toBe("lista nueva");
    expect(loader).toHaveBeenCalledTimes(2);
    // ... y deja de consultar: la lectura nueva si queda guardada.
    expect(await renderScope(read)).toBe("lista nueva");
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("sin invalidacion, una lectura se sirve de la cache (una sola llamada a la API)", async () => {
    const loader = vi.fn().mockResolvedValue("lista");
    const read = cachedApiCall(["listado"], [LISTINGS], loader);
    await renderScope(read);
    await renderScope(read);
    await renderScope(read);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("una invalidacion normal (sin render en curso) fuerza una lectura nueva", async () => {
    const loader = vi.fn().mockResolvedValueOnce("vieja").mockResolvedValue("nueva");
    const read = cachedApiCall(["listado"], [LISTINGS], loader);
    expect(await renderScope(read)).toBe("vieja");
    revalidateTag(LISTINGS);
    expect(await renderScope(read)).toBe("nueva");
  });

  it("invalidar un tag no descarta las lecturas de otros tags", async () => {
    const listado = vi.fn().mockResolvedValue("lista");
    const sitio = vi.fn().mockResolvedValue("sitio");
    const readListado = cachedApiCall(["listado"], [LISTINGS], listado);
    const readSitio = cachedApiCall(["sitio"], [SITE], sitio);
    await renderScope(readListado);
    await renderScope(readSitio);

    revalidateTag(LISTINGS);
    await renderScope(readListado);
    await renderScope(readSitio);

    expect(listado).toHaveBeenCalledTimes(2);
    expect(sitio).toHaveBeenCalledTimes(1);
  });

  it("una lectura con varios tags se descarta cuando se invalida cualquiera de ellos", async () => {
    const loader = vi.fn().mockResolvedValueOnce("vieja").mockResolvedValue("nueva");
    const read = cachedApiCall(["detalle"], [LISTINGS, SITE], loader);
    expect(await renderScope(read)).toBe("vieja");
    revalidateTag(SITE);
    expect(await renderScope(read)).toBe("nueva");
  });
});

describe("generacion de un tag", () => {
  it("es la misma durante un render aunque se invalide en el medio (todas las lecturas del render comparten clave)", async () => {
    const [first, second] = await renderScope(async () => {
      const first = await epochOf(LISTINGS);
      revalidateTag(LISTINGS);
      return [first, await epochOf(LISTINGS)] as const;
    });
    expect(second).toBe(first);
  });

  it("cambia en el render siguiente a una invalidacion y NO cambia sin invalidacion", async () => {
    const before = await renderScope(() => epochOf(LISTINGS));
    expect(await renderScope(() => epochOf(LISTINGS))).toBe(before);
    revalidateTag(LISTINGS);
    expect(await renderScope(() => epochOf(LISTINGS))).not.toBe(before);
  });

  it("es independiente por tag", async () => {
    const site = await renderScope(() => epochOf(SITE));
    revalidateTag(LISTINGS);
    expect(await renderScope(() => epochOf(SITE))).toBe(site);
  });

  it("si la entrada centinela falla, la lectura sigue funcionando (nunca un error para el visitante)", async () => {
    probeFailure = true;
    const loader = vi.fn().mockResolvedValue("lista");
    await expect(renderScope(cachedApiCall(["listado"], [LISTINGS], loader))).resolves.toBe(
      "lista",
    );
  });
});
