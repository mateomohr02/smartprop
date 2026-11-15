import { describe, expect, it } from "vitest";
import {
  buildInquiryPayload,
  fieldKeyOf,
  fieldsFromErrors,
  retryMinutes,
  validateInquiry,
  type InquiryValues,
} from "./form";

const OK: InquiryValues = {
  name: "Maria Gomez",
  email: "maria@example.com",
  phone: "",
  message: "Hola",
  consent: true,
};

describe("validateInquiry", () => {
  it("un formulario completo es valido", () => {
    expect(validateInquiry(OK)).toEqual([]);
    expect(validateInquiry({ ...OK, email: "", phone: "+54 9 343 412-3456" })).toEqual([]);
  });

  it("nombre vacio o solo espacios", () => {
    expect(validateInquiry({ ...OK, name: "   " })).toEqual(["name"]);
  });

  it("sin email ni telefono el error va al campo de email (S3)", () => {
    expect(validateInquiry({ ...OK, email: " ", phone: "" })).toEqual(["email"]);
  });

  it("email con forma invalida", () => {
    for (const email of ["maria", "maria@", "@example.com", "ma ria@example.com", "a@b"]) {
      expect(validateInquiry({ ...OK, email }), email).toEqual(["email"]);
    }
  });

  it("sin consentimiento", () => {
    expect(validateInquiry({ ...OK, consent: false })).toEqual(["consent"]);
  });

  it("junta todos los errores en el orden del formulario", () => {
    expect(
      validateInquiry({ name: "", email: "", phone: "", message: "", consent: false }),
    ).toEqual(["name", "email", "consent"]);
  });
});

describe("fieldKeyOf / fieldsFromErrors", () => {
  it("mapea los campos del schema compartido y de la API", () => {
    expect(fieldKeyOf("name")).toBe("name");
    expect(fieldKeyOf("email")).toBe("email");
    expect(fieldKeyOf("phone")).toBe("phone");
    expect(fieldKeyOf("message")).toBe("message");
    expect(fieldKeyOf("consent")).toBe("consent");
    expect(fieldKeyOf("turnstileToken")).toBe("captcha");
  });

  it("lo desconocido (version del consentimiento, locale, listingId, form) es un error general", () => {
    for (const field of ["consentTextVersion", "locale", "listingId", "form", "", "clientIp"]) {
      expect(fieldKeyOf(field), field).toBe("general");
    }
  });

  it("sin repetidos y en el orden del formulario", () => {
    expect(
      fieldsFromErrors([
        { field: "consent" },
        { field: "email" },
        { field: "email" },
        { field: "x" },
        { field: "name" },
      ]),
    ).toEqual(["name", "email", "consent", "general"]);
  });

  it("sin errores por campo (un 422 sin detalle) → sin campos", () => {
    expect(fieldsFromErrors([])).toEqual([]);
  });
});

describe("buildInquiryPayload", () => {
  const ctx = {
    locale: "es",
    listingId: "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d",
    consentTextVersion: 3,
    turnstileToken: "tok",
    honeypot: "",
  };

  it("arma el cuerpo del contrato: sin tenantId, con consentimiento y version del texto", () => {
    const body = buildInquiryPayload(OK, ctx);
    expect(body).toEqual({
      name: "Maria Gomez",
      email: "maria@example.com",
      message: "Hola",
      listingId: ctx.listingId,
      locale: "es",
      consent: true,
      consentTextVersion: 3,
      website: "",
      turnstileToken: "tok",
    });
    expect(JSON.stringify(body)).not.toMatch(/tenant/i);
  });

  it("omite lo vacio y la publicacion si es una consulta general; recorta espacios", () => {
    const body = buildInquiryPayload(
      { ...OK, name: "  Ana ", email: "", phone: " 3434123456 ", message: "  " },
      { ...ctx, listingId: undefined },
    );
    expect(body).toMatchObject({ name: "Ana", phone: "3434123456" });
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("message");
    expect(body).not.toHaveProperty("listingId");
    expect(body).not.toHaveProperty("attribution");
  });

  it("incluye la atribucion si la hay", () => {
    const body = buildInquiryPayload(OK, { ...ctx, attribution: { clickId: "gclid" } });
    expect(body.attribution).toEqual({ clickId: "gclid" });
  });
});

describe("retryMinutes", () => {
  it("redondea hacia arriba y nunca muestra 0", () => {
    expect(retryMinutes(1)).toBe(1);
    expect(retryMinutes(60)).toBe(1);
    expect(retryMinutes(61)).toBe(2);
    expect(retryMinutes(3600)).toBe(60);
  });

  it("sin dato → null", () => {
    expect(retryMinutes(null)).toBeNull();
    expect(retryMinutes(0)).toBeNull();
    expect(retryMinutes(Number.NaN)).toBeNull();
  });
});
