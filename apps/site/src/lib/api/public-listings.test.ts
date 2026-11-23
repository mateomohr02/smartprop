import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const apiFetch = vi.fn();
const cachedCalls: Array<{
  keyParts: readonly string[];
  tags: readonly string[];
  options?: { revalidate?: number } | undefined;
}> = [];

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/config/env", () => ({ getServerEnv: () => ({ TENANT_ID: TENANT }) }));
vi.mock("./client", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));
// `cachedApiCall` real usa `unstable_cache` (necesita el runtime de Next): se reemplaza por una version que ejecuta la carga y registra la clave y los tags.
vi.mock("./public", () => ({
  cachedApiCall: <T>(
    keyParts: readonly string[],
    tags: readonly string[],
    load: () => Promise<T>,
    options?: { revalidate?: number },
  ) => {
    cachedCalls.push({ keyParts, tags, options });
    return load;
  },
}));

import { ApiGoneError, ApiNotFoundError, ApiUnavailableError } from "./errors";
import {
  getAmenityOptions,
  getListingDetail,
  getListingsPage,
  getLocations,
  getMapPoints,
  getPropertyTypeOptions,
  getSitemap,
} from "./public-listings";

beforeEach(() => {
  apiFetch.mockReset();
  cachedCalls.length = 0;
});

describe("lecturas del listado: query de la API en unidad minima, tags del tenant", () => {
  it("los precios de la URL (unidades enteras) viajan a la API en centavos", async () => {
    apiFetch.mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0, totalPages: 0 });
    await getListingsPage(
      {
        sort: "price_asc",
        page: 2,
        operation: "sale",
        currency: "USD",
        priceMin: 145000,
        priceMax: 200000,
        bedrooms: 3,
      },
      "es",
    );
    const [path, options] = apiFetch.mock.calls[0] as [string, { query: Record<string, string> }];
    expect(path).toBe("/public/listings");
    expect(options.query).toMatchObject({
      locale: "es",
      operation: "sale",
      currency: "USD",
      priceMin: "14500000",
      priceMax: "20000000",
      bedrooms: "3",
      sort: "price_asc",
      page: "2",
      pageSize: "12",
    });
    expect(cachedCalls[0]!.tags).toEqual([`tenant:${TENANT}:listings`]);
  });

  it("nunca manda el tenant por query: sale de la firma del servidor", async () => {
    apiFetch.mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0, totalPages: 0 });
    await getListingsPage({ sort: "recent", page: 1 }, "es");
    const options = apiFetch.mock.calls[0]![1] as { query: Record<string, string> };
    expect(Object.keys(options.query).join(",")).not.toMatch(/tenant/i);
  });

  it("Destacadas: featured=true y el tamano de la configuracion", async () => {
    apiFetch.mockResolvedValue({ items: [], page: 1, pageSize: 6, total: 0, totalPages: 0 });
    await getListingsPage({ sort: "recent", page: 1 }, "pt", { featured: true, pageSize: 6 });
    const options = apiFetch.mock.calls[0]![1] as { query: Record<string, string> };
    expect(options.query).toMatchObject({ featured: "true", pageSize: "6", locale: "pt" });
  });

  it("la clave de cache es la query canonica: filtros iguales, misma clave sin importar el orden", async () => {
    apiFetch.mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0, totalPages: 0 });
    await getListingsPage({ sort: "recent", page: 1, operation: "sale", bedrooms: 3 }, "es");
    await getListingsPage({ bedrooms: 3, operation: "sale", page: 1, sort: "recent" }, "es");
    expect(cachedCalls[0]!.keyParts).toEqual(cachedCalls[1]!.keyParts);
    expect(cachedCalls[0]!.keyParts[1]).toBe(TENANT);
  });

  it("el mapa no manda orden ni paginacion", async () => {
    apiFetch.mockResolvedValue({ points: [], truncated: false });
    await getMapPoints({ sort: "recent", page: 3, operation: "rent" }, "es");
    const [path, options] = apiFetch.mock.calls[0] as [string, { query: Record<string, string> }];
    expect(path).toBe("/public/listings/map");
    expect(options.query).toEqual({ locale: "es", operation: "rent" });
    expect(cachedCalls[0]!.tags).toEqual([`tenant:${TENANT}:listings`]);
  });

  it("ubicaciones y sitemap con sus tags", async () => {
    apiFetch.mockResolvedValue({ localities: [] });
    await getLocations("es");
    apiFetch.mockResolvedValue({});
    await getSitemap();
    expect(cachedCalls.map((c) => c.tags)).toEqual([
      [`tenant:${TENANT}:locations`],
      [`tenant:${TENANT}:sitemap`],
    ]);
  });
});

describe("detalle: 404 y 410 son resultados, y los parametros se validan antes de llamar", () => {
  it("200: el DTO, con tag de listados", async () => {
    const listing = makeListingDetail();
    apiFetch.mockResolvedValue(listing);
    expect(await getListingDetail("es", listing.slug)).toEqual({ kind: "ok", listing });
    expect(apiFetch.mock.calls[0]![0]).toBe(`/public/listings/es/${listing.slug}`);
    expect(cachedCalls[0]!.tags).toEqual([`tenant:${TENANT}:listings`]);
  });

  it("404 -> not_found y 410 -> gone: resultados con TTL corto (una URL inventada no vive mas de un minuto)", async () => {
    apiFetch.mockRejectedValueOnce(new ApiNotFoundError("NOT_FOUND"));
    expect(await getListingDetail("es", "no-existe")).toEqual({ kind: "not_found" });
    expect(cachedCalls.at(-1)).toMatchObject({ options: { revalidate: 60 } });
    apiFetch.mockRejectedValueOnce(new ApiGoneError("LISTING_GONE"));
    expect(await getListingDetail("es", "vendida")).toEqual({ kind: "gone" });
  });

  it("un error de la API (caida, contrato roto) se propaga: no se cachea como 404", async () => {
    apiFetch.mockRejectedValueOnce(new ApiUnavailableError(503));
    await expect(getListingDetail("es", "casa")).rejects.toBeInstanceOf(ApiUnavailableError);
  });

  it.each(["../x", "a/b", "A", "a b", "", "a".repeat(121), "a%2fb", "x?y=1"])(
    "slug %j: not_found SIN llamar a la API",
    async (slug) => {
      expect(await getListingDetail("es", slug)).toEqual({ kind: "not_found" });
      expect(apiFetch).not.toHaveBeenCalled();
    },
  );

  it("un idioma invalido tampoco llama", async () => {
    expect(await getListingDetail("xx" as never, "casa")).toEqual({ kind: "not_found" });
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe("opciones del filtro 'Tipo' (interino)", () => {
  it("tipos distintos de la primera pagina, ordenados por nombre", async () => {
    const casa = toCard(makeListingDetail());
    const depto = toCard(
      makeListingDetail({
        id: "6c8f2d3f-0b4e-4f90-9d72-3e5b7c9d1f20",
        slug: "depto",
        propertyType: { name: "Departamento", slug: "departamento" },
      }),
    );
    apiFetch.mockResolvedValue({
      items: [depto, casa, casa],
      page: 1,
      pageSize: 100,
      total: 3,
      totalPages: 1,
    });
    expect(await getPropertyTypeOptions("es")).toEqual([
      { name: "Casa", slug: "casa" },
      { name: "Departamento", slug: "departamento" },
    ]);
    const options = apiFetch.mock.calls[0]![1] as { query: Record<string, string> };
    expect(options.query.pageSize).toBe("100");
  });
});

describe("claves inventables: TTL corto para precios y paginas profundas", () => {
  it("con min/max o pagina >= 4 la lectura vence en minutos; sin ellos, la red de seguridad de 1 h", async () => {
    const { isVolatileQuery, VOLATILE_REVALIDATE_SECONDS } = await import("./public-listings");
    expect(isVolatileQuery({ sort: "recent", page: 1 })).toBe(false);
    expect(isVolatileQuery({ sort: "recent", page: 3, operation: "sale" })).toBe(false);
    expect(isVolatileQuery({ sort: "recent", page: 4 })).toBe(true);
    expect(isVolatileQuery({ sort: "price_asc", page: 1, currency: "USD", priceMin: 5 })).toBe(
      true,
    );
    expect(VOLATILE_REVALIDATE_SECONDS).toBeLessThanOrEqual(300);
  });
});

describe("getAmenityOptions (D32): GET /public/amenities", () => {
  it("pide las comodidades del idioma, con el tag de listados del tenant, y devuelve la lista de la API", async () => {
    const amenities = [
      { name: "Pileta", slug: "pileta" },
      { name: "Quincho", slug: "quincho" },
    ];
    apiFetch.mockResolvedValue({ amenities });
    await expect(getAmenityOptions("pt")).resolves.toEqual(amenities);
    const [path, options] = apiFetch.mock.calls[0] as [string, { query: Record<string, string> }];
    expect(path).toBe("/public/amenities");
    expect(options.query).toEqual({ locale: "pt" });
    expect(cachedCalls[0]?.tags).toEqual([`tenant:${TENANT}:listings`]);
    expect(cachedCalls[0]?.keyParts).toContain("public-amenities");
  });

  it("un error de la API se propaga (el listado muestra su pagina de error)", async () => {
    apiFetch.mockRejectedValue(new ApiUnavailableError());
    await expect(getAmenityOptions("es")).rejects.toBeInstanceOf(ApiUnavailableError);
  });
});
