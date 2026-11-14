import { describe, expect, it } from "vitest";
import { isSafeApiPath, readJson } from "./client";

describe("isSafeApiPath (tras decodificar)", () => {
  it.each([
    "/public/site",
    "/public/listings/es/casa-en-venta",
    "/public/listings/es/casa%20%C3%B1and%C3%BA%20%3F%23",
    "/public/a.b/c",
  ])("acepta %s", (path) => {
    expect(isSafeApiPath(path)).toBe(true);
  });

  it.each([
    "/public/%2e%2e/admin",
    "/public/%2E%2E/admin",
    "/public/%2e/x",
    "/public/./x",
    "/public/../x",
    "/public/a%2fb",
    "/public/a%2Fb",
    "/public/a%5cb",
    "/public/a%5Cb",
    "/public/a%00b",
    "/public/a%0ab",
    "/public/%zz",
    "/public/%e0%a4%a",
    "//otro/x",
    "public/x",
    "/public/a b",
    "/public/a?x=1",
    "/public/a#x",
  ])("rechaza %s", (path) => {
    expect(isSafeApiPath(path)).toBe(false);
  });
});

describe("readJson: tope real de bytes", () => {
  const stream = (chunks: string[]) =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          controller.close();
        },
      }),
    );

  it("lee un JSON en varios trozos", async () => {
    expect(await readJson(stream(['{"a":', "1}"]))).toEqual({ a: 1 });
  });

  it("corta una respuesta chunked que excede el tope aunque no declare Content-Length", async () => {
    const big = "x".repeat(600);
    expect(await readJson(stream(['{"a":"', big, big, big, '"}']), 1000)).toBeUndefined();
  });

  it("cancela el stream al pasarse del tope (no sigue descargando)", async () => {
    let cancelled = false;
    const res = new Response(
      new ReadableStream({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode("x".repeat(400)));
        },
        cancel() {
          cancelled = true;
        },
      }),
    );
    expect(await readJson(res, 1000)).toBeUndefined();
    expect(cancelled).toBe(true);
  });

  it("rechaza por Content-Length declarado sin leer", async () => {
    const res = new Response("{}", { headers: { "content-length": "999999999" } });
    expect(await readJson(res, 1000)).toBeUndefined();
  });

  it("devuelve undefined si no es JSON o no hay cuerpo", async () => {
    expect(await readJson(stream(["no-json"]))).toBeUndefined();
    expect(await readJson(new Response(null, { status: 204 }))).toBeUndefined();
  });
});
