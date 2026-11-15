import { describe, expect, it } from "vitest";
import { isSameOriginRequest, readBodyText } from "./same-origin";

const make = (headers: Record<string, string>, body = "x") =>
  new Request("https://inmo.example/api/leads", { method: "POST", headers, body });

describe("isSameOriginRequest", () => {
  it("acepta el pedido del propio sitio", () => {
    expect(
      isSameOriginRequest(
        make({
          origin: "https://inmo.example",
          host: "inmo.example",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).toBe(true);
  });

  it("acepta un cliente sin Origin ni Sec-Fetch-Site (no es un navegador: lo frenan Turnstile y la API)", () => {
    expect(isSameOriginRequest(make({}))).toBe(true);
  });

  it("rechaza otro origen, aunque sea un subdominio", () => {
    expect(
      isSameOriginRequest(make({ origin: "https://otro.example", host: "inmo.example" })),
    ).toBe(false);
    expect(
      isSameOriginRequest(make({ origin: "https://a.inmo.example", host: "inmo.example" })),
    ).toBe(false);
  });

  it("rechaza lo que el navegador marca como cross-site o same-site", () => {
    expect(isSameOriginRequest(make({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(isSameOriginRequest(make({ "sec-fetch-site": "same-site" }))).toBe(false);
  });

  it("rechaza un Origin ilegible", () => {
    expect(isSameOriginRequest(make({ origin: "no-es-url", host: "inmo.example" }))).toBe(false);
  });
});

describe("readBodyText", () => {
  it("lee un cuerpo dentro del tope", async () => {
    expect(await readBodyText(make({}, "hola"), 10)).toBe("hola");
  });

  it("devuelve null si el cuerpo real supera el tope, aunque no declare el largo", async () => {
    expect(await readBodyText(make({}, "a".repeat(50)), 10)).toBeNull();
  });

  it("devuelve null si Content-Length ya declara mas que el tope", async () => {
    expect(await readBodyText(make({ "content-length": "5000" }, "a"), 10)).toBeNull();
  });
});
