import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import type { ServerApiResponse } from "@/lib/api/server/transport";
import type { InquiryRequestBody } from "../schemas/inquiry.schema";
import {
  COMMERCIAL_INQUIRY_ENDPOINT,
  FAKE_INQUIRY_TOKENS,
  fakeInquiryApi,
  getCommercialInquiryApi,
  httpInquiryApi,
  resultFromResponse,
} from "./inquiry-api";
import { submitInquiry } from "./submit-inquiry";

const callApi = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server/transport", () => ({ callApi }));

const body: InquiryRequestBody = {
  name: "Ana",
  email: "ana@example.com",
  message: "Quiero conocer SmartProp",
  consent: true,
  website: "",
  turnstileToken: FAKE_INQUIRY_TOKENS.valid,
};

function response(status: number, rest: Partial<ServerApiResponse> = {}): ServerApiResponse {
  return { status, body: undefined, setCookies: [], retryAfterSeconds: null, ...rest };
}

afterEach(() => callApi.mockReset());

describe("resultFromResponse (contrato esperado)", () => {
  it("201 y 200 simulado son indistinguibles: aceptada", () => {
    expect(resultFromResponse(response(201))).toEqual({ kind: "accepted" });
    expect(resultFromResponse(response(200))).toEqual({ kind: "accepted" });
  });

  it("422 trae los errores por campo", () => {
    const result = resultFromResponse(
      response(422, {
        body: {
          status: "error",
          errors: [{ field: "email", message: "El email no es válido" }, 7],
        },
      }),
    );
    expect(result).toEqual({
      kind: "validation",
      fieldErrors: [{ field: "email", message: "El email no es válido" }],
    });
  });

  it("429 usa Retry-After (o 15 minutos por defecto)", () => {
    expect(resultFromResponse(response(429, { retryAfterSeconds: 90 }))).toEqual({
      kind: "rate_limited",
      retryAfterSeconds: 90,
    });
    expect(resultFromResponse(response(429))).toEqual({
      kind: "rate_limited",
      retryAfterSeconds: 900,
    });
  });

  it.each([503, 502, 500, 404])("%s es no disponible", (status) => {
    expect(resultFromResponse(response(status))).toEqual({ kind: "unavailable" });
  });
});

describe("httpInquiryApi", () => {
  it("hace POST a public/commercial-inquiries con la IP firmada y el cuerpo exacto", async () => {
    callApi.mockResolvedValue(response(201));
    const result = await httpInquiryApi.submit(body, { clientIp: { "X-SP-Client-Ip": "1.2.3.4" } });
    expect(result).toEqual({ kind: "accepted" });
    expect(callApi).toHaveBeenCalledWith(COMMERCIAL_INQUIRY_ENDPOINT, {
      method: "POST",
      body,
      clientIp: { "X-SP-Client-Ip": "1.2.3.4" },
    });
    expect(COMMERCIAL_INQUIRY_ENDPOINT).toBe("public/commercial-inquiries");
  });

  it("un error de red es no disponible", async () => {
    callApi.mockRejectedValue(new ApiError("sin red", { kind: "network" }));
    expect(await httpInquiryApi.submit(body, { clientIp: {} })).toEqual({ kind: "unavailable" });
  });
});

describe("fakeInquiryApi", () => {
  it.each([
    [FAKE_INQUIRY_TOKENS.valid, "accepted"],
    [FAKE_INQUIRY_TOKENS.invalid, "accepted"],
    [FAKE_INQUIRY_TOKENS.unavailable, "unavailable"],
    [FAKE_INQUIRY_TOKENS.limited, "rate_limited"],
    [FAKE_INQUIRY_TOKENS.rejected, "validation"],
  ])("token %s -> %s", async (turnstileToken, kind) => {
    const result = await fakeInquiryApi.submit({ ...body, turnstileToken }, { clientIp: {} });
    expect(result.kind).toBe(kind);
  });

  it("honeypot lleno: exito simulado aunque el token diga otra cosa", async () => {
    const result = await fakeInquiryApi.submit(
      { ...body, website: "http://spam", turnstileToken: FAKE_INQUIRY_TOKENS.unavailable },
      { clientIp: {} },
    );
    expect(result).toEqual({ kind: "accepted" });
  });
});

describe("getCommercialInquiryApi", () => {
  it("por defecto usa HTTP; con driver=fake usa el falso", () => {
    expect(getCommercialInquiryApi({})).toBe(httpInquiryApi);
    expect(getCommercialInquiryApi({ COMMERCIAL_INQUIRY_DRIVER: "fake" })).toBe(fakeInquiryApi);
  });

  it("el falso jamas corre en produccion", () => {
    expect(() =>
      getCommercialInquiryApi({ COMMERCIAL_INQUIRY_DRIVER: "fake", VERCEL_ENV: "production" }),
    ).toThrow(/produccion/);
  });
});

describe("submitInquiry", () => {
  const input = {
    name: "Ana",
    email: "ana@example.com",
    phone: "",
    message: "Quiero conocer SmartProp",
    consent: true,
    website: "",
    turnstileToken: "tok",
  };

  it("valida en el servidor antes de llamar a la API", async () => {
    const api = { submit: vi.fn() };
    const result = await submitInquiry({ ...input, consent: false }, api, {});
    expect(result).toMatchObject({ ok: false, kind: "validation" });
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("traduce cada resultado de la API", async () => {
    const make = (r: Awaited<ReturnType<typeof fakeInquiryApi.submit>>) => ({
      submit: vi.fn().mockResolvedValue(r),
    });
    expect(await submitInquiry(input, make({ kind: "accepted" }), {})).toEqual({ ok: true });
    expect(
      await submitInquiry(input, make({ kind: "rate_limited", retryAfterSeconds: 60 }), {}),
    ).toEqual({ ok: false, kind: "limited", retryAfterSeconds: 60 });
    expect(await submitInquiry(input, make({ kind: "unavailable" }), {})).toEqual({
      ok: false,
      kind: "unavailable",
    });
    expect(
      await submitInquiry(
        input,
        make({ kind: "validation", fieldErrors: [{ field: "email", message: "mal" }] }),
        {},
      ),
    ).toEqual({ ok: false, kind: "validation", fieldErrors: { email: "mal" } });
  });

  it("manda a la API el cuerpo del contrato y la IP firmada", async () => {
    const api = { submit: vi.fn().mockResolvedValue({ kind: "accepted" }) };
    await submitInquiry(input, api, { "X-SP-Client-Ip": "9.9.9.9" });
    expect(api.submit).toHaveBeenCalledWith(
      {
        name: "Ana",
        email: "ana@example.com",
        message: "Quiero conocer SmartProp",
        consent: true,
        website: "",
        turnstileToken: "tok",
      },
      { clientIp: { "X-SP-Client-Ip": "9.9.9.9" } },
    );
  });
});
