import {
  commercialInquiryFormStateFromOutcome,
  type CommercialInquiryRequest,
} from "@smartprop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import type { ServerApiResponse } from "@/lib/api/server/transport";
import {
  COMMERCIAL_INQUIRY_ENDPOINT,
  FAKE_INQUIRY_TOKENS,
  fakeInquiryApi,
  getCommercialInquiryApi,
  httpInquiryApi,
  outcomeFromResponse,
} from "./inquiry-api";
import { submitInquiry } from "./submit-inquiry";

const callApi = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server/transport", () => ({ callApi }));

const body: CommercialInquiryRequest = {
  name: "Ana",
  email: "ana@example.com",
  message: "Quiero conocer SmartProp",
  consent: true,
  consentTextVersion: 1,
  website: "",
  turnstileToken: FAKE_INQUIRY_TOKENS.valid,
};

function response(status: number, rest: Partial<ServerApiResponse> = {}): ServerApiResponse {
  return { status, body: undefined, setCookies: [], retryAfterSeconds: null, ...rest };
}

const stateOf = (r: ServerApiResponse) =>
  commercialInquiryFormStateFromOutcome(outcomeFromResponse(r));

afterEach(() => callApi.mockReset());

describe("respuesta de la API -> estado del contrato", () => {
  it("201 y 200 simulado son indistinguibles: exito", () => {
    expect(stateOf(response(201))).toEqual({ status: "success" });
    expect(stateOf(response(200))).toEqual({ status: "success" });
  });

  it("422 trae los errores por campo", () => {
    expect(
      stateOf(
        response(422, {
          body: {
            status: "error",
            errors: [{ field: "email", message: "El email no es válido" }, 7],
          },
        }),
      ),
    ).toEqual({
      status: "error",
      reason: "validation",
      fieldErrors: [{ field: "email", message: "El email no es válido" }],
    });
  });

  it("429 usa Retry-After", () => {
    expect(stateOf(response(429, { retryAfterSeconds: 90 }))).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 90,
    });
  });

  it.each([503, 502, 500, 404, 403])("%s es no disponible", (status) => {
    expect(stateOf(response(status))).toEqual({ status: "error", reason: "unavailable" });
  });
});

describe("httpInquiryApi", () => {
  it("hace POST a public/commercial-inquiries con la IP firmada y el cuerpo exacto", async () => {
    callApi.mockResolvedValue(response(201));
    const outcome = await httpInquiryApi.submit(body, {
      clientIp: { "X-SP-Client-Ip": "1.2.3.4" },
    });
    expect(outcome).toEqual({ kind: "response", httpStatus: 201 });
    expect(callApi).toHaveBeenCalledWith(COMMERCIAL_INQUIRY_ENDPOINT, {
      method: "POST",
      body,
      clientIp: { "X-SP-Client-Ip": "1.2.3.4" },
    });
    expect(COMMERCIAL_INQUIRY_ENDPOINT).toBe("public/commercial-inquiries");
  });

  it("un error de red es network_error (estado: no disponible)", async () => {
    callApi.mockRejectedValue(new ApiError("sin red", { kind: "network" }));
    const outcome = await httpInquiryApi.submit(body, { clientIp: {} });
    expect(outcome).toEqual({ kind: "network_error" });
    expect(commercialInquiryFormStateFromOutcome(outcome)).toEqual({
      status: "error",
      reason: "unavailable",
    });
  });
});

describe("fakeInquiryApi", () => {
  it.each([
    [FAKE_INQUIRY_TOKENS.valid, "success"],
    [FAKE_INQUIRY_TOKENS.invalid, "success"],
    [FAKE_INQUIRY_TOKENS.unavailable, "error"],
    [FAKE_INQUIRY_TOKENS.limited, "rate_limited"],
    [FAKE_INQUIRY_TOKENS.rejected, "error"],
  ])("token %s -> %s", async (turnstileToken, status) => {
    const outcome = await fakeInquiryApi.submit({ ...body, turnstileToken }, { clientIp: {} });
    expect(commercialInquiryFormStateFromOutcome(outcome).status).toBe(status);
  });

  it("honeypot lleno: exito simulado aunque el token diga otra cosa", async () => {
    const outcome = await fakeInquiryApi.submit(
      { ...body, website: "http://spam", turnstileToken: FAKE_INQUIRY_TOKENS.unavailable },
      { clientIp: {} },
    );
    expect(commercialInquiryFormStateFromOutcome(outcome)).toEqual({ status: "success" });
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

describe("submitInquiry (validacion autoritativa del contrato)", () => {
  const input = { ...body, turnstileToken: "tok" };

  it("rechaza en el servidor sin llamar a la API: consentimiento, email, campos no declarados", async () => {
    const api = { submit: vi.fn() };
    for (const bad of [
      { ...input, consent: false },
      { ...input, email: "" },
      { ...input, tenantId: "x" },
    ]) {
      expect(await submitInquiry(bad, api, {})).toMatchObject({
        status: "error",
        reason: "validation",
      });
    }
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("manda a la API el cuerpo del contrato y la IP firmada, y devuelve el estado", async () => {
    const api = { submit: vi.fn().mockResolvedValue({ kind: "response", httpStatus: 201 }) };
    const state = await submitInquiry(input, api, { "X-SP-Client-Ip": "9.9.9.9" });
    expect(state).toEqual({ status: "success" });
    expect(api.submit).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Ana", consentTextVersion: 1, turnstileToken: "tok" }),
      { clientIp: { "X-SP-Client-Ip": "9.9.9.9" } },
    );
  });

  it("429 y red caida", async () => {
    const limited = {
      submit: vi
        .fn()
        .mockResolvedValue({ kind: "response", httpStatus: 429, retryAfterSeconds: 60 }),
    };
    expect(await submitInquiry(input, limited, {})).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 60,
    });
    const down = { submit: vi.fn().mockResolvedValue({ kind: "network_error" }) };
    expect(await submitInquiry(input, down, {})).toEqual({
      status: "error",
      reason: "unavailable",
    });
  });
});
