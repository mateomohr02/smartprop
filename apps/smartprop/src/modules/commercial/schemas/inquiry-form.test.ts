import {
  COMMERCIAL_MESSAGE_MAX,
  COMMERCIAL_MESSAGE_MIN,
  CommercialInquiryRequestSchema,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { COMMERCIAL_PRIVACY_POLICY_VERSION } from "../content/legal";
import {
  INQUIRY_LIMITS,
  buildInquiryRequest,
  inquiryResolver,
  retryMinutes,
  validateInquiryForm,
  type InquiryFormValues,
} from "./inquiry-form";

const valid: InquiryFormValues = {
  name: "  Ana Pérez ",
  email: " ana@example.com ",
  phone: "",
  message: "Quiero conocer SmartProp para mi inmobiliaria",
  consent: true,
  website: "",
};

describe("validacion del navegador", () => {
  it("acepta una consulta valida con telefono vacio", () => {
    expect(validateInquiryForm(valid)).toEqual({});
    expect(inquiryResolver(valid).errors).toEqual({});
  });

  it.each([
    ["nombre vacio", { name: "" }, "name"],
    ["email vacio (obligatorio)", { email: "" }, "email"],
    ["email malo", { email: "no-es-email" }, "email"],
    ["telefono invalido", { phone: "abc" }, "phone"],
    ["mensaje corto", { message: "hola" }, "message"],
    ["mensaje largo", { message: "x".repeat(2001) }, "message"],
    ["sin consentimiento", { consent: false }, "consent"],
  ])("rechaza %s", (_name, patch, field) => {
    const errors = validateInquiryForm({ ...valid, ...patch });
    expect(Object.keys(errors)).toEqual([field]);
    expect(Object.keys(inquiryResolver({ ...valid, ...patch }).errors)).toEqual([field]);
  });

  it("los limites duplicados coinciden con packages/shared", () => {
    expect(INQUIRY_LIMITS.messageMin).toBe(COMMERCIAL_MESSAGE_MIN);
    expect(INQUIRY_LIMITS.messageMax).toBe(COMMERCIAL_MESSAGE_MAX);
    const tooLongName = CommercialInquiryRequestSchema.safeParse(
      buildInquiryRequest({ ...valid, name: "x".repeat(INQUIRY_LIMITS.nameMax + 1) }, "tok"),
    );
    expect(tooLongName.success).toBe(false);
    const okName = CommercialInquiryRequestSchema.safeParse(
      buildInquiryRequest({ ...valid, name: "x".repeat(INQUIRY_LIMITS.nameMax) }, "tok"),
    );
    expect(okName.success).toBe(true);
  });
});

describe("buildInquiryRequest", () => {
  it("arma el cuerpo del contrato: version de la politica, honeypot y token; omite el telefono vacio", () => {
    const body = buildInquiryRequest(valid, "tok");
    expect(body).toEqual({
      name: "Ana Pérez",
      email: "ana@example.com",
      message: valid.message,
      consent: true,
      consentTextVersion: COMMERCIAL_PRIVACY_POLICY_VERSION,
      website: "",
      turnstileToken: "tok",
    });
    expect(CommercialInquiryRequestSchema.safeParse(body).success).toBe(true);
  });

  it("con telefono lo manda y el contrato lo compacta", () => {
    const body = buildInquiryRequest({ ...valid, phone: "+54 3751 61-3750" }, "tok");
    const parsed = CommercialInquiryRequestSchema.parse(body);
    expect(parsed.phone).toBe("+543751613750");
  });
});

describe("retryMinutes", () => {
  it("redondea hacia arriba y nunca baja de 1", () => {
    expect(retryMinutes(120)).toBe(2);
    expect(retryMinutes(61)).toBe(2);
    expect(retryMinutes(5)).toBe(1);
    expect(retryMinutes(null)).toBe(1);
  });
});
