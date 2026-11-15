import { beforeEach, describe, expect, it, vi } from "vitest";
import { makePostCard, makePostDetail } from "@/test-utils/post-dto";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const apiFetch = vi.fn();
const cachedCalls: Array<{
  keyParts: readonly string[];
  tags: readonly string[];
  options?: { revalidate?: number | undefined } | undefined;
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
    options?: { revalidate?: number | undefined },
  ) => {
    cachedCalls.push({ keyParts, tags, options });
    return load;
  },
}));

import { ApiNotFoundError, ApiUnavailableError } from "./errors";
import { getPostDetail, getPostsPage } from "./public-posts";

beforeEach(() => {
  apiFetch.mockReset();
  cachedCalls.length = 0;
});

describe("lecturas del blog: ruta de la API, tags y cache", () => {
  it("la lista pide idioma, pagina y tamano, con el tag de notas del tenant del entorno", async () => {
    apiFetch.mockResolvedValue({
      items: [makePostCard()],
      page: 1,
      pageSize: 12,
      total: 1,
      totalPages: 1,
    });
    await getPostsPage("pt", 1, 12);
    expect(apiFetch).toHaveBeenCalledWith(
      "/public/posts",
      expect.objectContaining({ query: { locale: "pt", page: "1", pageSize: "12" } }),
    );
    expect(cachedCalls[0]?.tags).toEqual([`tenant:${TENANT}:posts`]);
    expect(cachedCalls[0]?.keyParts).toContain(TENANT);
    expect(JSON.stringify(apiFetch.mock.calls[0])).not.toMatch(/tenant/i);
  });

  it("las paginas profundas (que un bot puede inventar) vencen pronto; la primera no", async () => {
    apiFetch.mockResolvedValue({ items: [], page: 1, pageSize: 12, total: 0, totalPages: 0 });
    await getPostsPage("es", 1);
    await getPostsPage("es", 7);
    expect(cachedCalls[0]?.options?.revalidate).toBeUndefined();
    expect(cachedCalls[1]?.options?.revalidate).toBe(60);
  });

  it("el detalle va a /public/posts/:locale/:slug y se etiqueta con notas y publicaciones", async () => {
    const post = makePostDetail();
    apiFetch.mockResolvedValue(post);
    const lookup = await getPostDetail("es", "como-calcular-el-valor-de-tu-casa");
    expect(lookup).toEqual({ kind: "ok", post });
    expect(apiFetch.mock.calls[0]?.[0]).toBe("/public/posts/es/como-calcular-el-valor-de-tu-casa");
    expect(cachedCalls[0]?.tags).toEqual([`tenant:${TENANT}:posts`, `tenant:${TENANT}:listings`]);
    expect(cachedCalls[0]?.options?.revalidate).toBe(60);
  });

  it("un 404 de la API es un RESULTADO (not_found), no una excepcion", async () => {
    apiFetch.mockRejectedValueOnce(new ApiNotFoundError());
    expect(await getPostDetail("es", "borrador-o-archivada")).toEqual({ kind: "not_found" });
  });

  it("un slug con forma invalida es not_found SIN llamar a la API", async () => {
    for (const slug of ["../etc/passwd", "Con Espacios", "a/b", "", "%2e%2e", "x".repeat(500)]) {
      expect(await getPostDetail("es", slug)).toEqual({ kind: "not_found" });
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("cualquier otro error (red, 5xx) se propaga: no se cachea como 404", async () => {
    apiFetch.mockRejectedValueOnce(new ApiUnavailableError());
    await expect(getPostDetail("es", "una-nota")).rejects.toBeInstanceOf(ApiUnavailableError);
  });
});
