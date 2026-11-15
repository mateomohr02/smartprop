import { describe, expect, it } from "vitest";
import { InquiryFormSchema, InquiryInputSchema, toRequestBody } from "./inquiry.schema";

const valid = {
  name: "  Ana Pérez ",
  email: " ana@example.com ",
  phone: "",
  message: "Quiero conocer SmartProp para mi inmobiliaria",
  consent: true,
  website: "",
};

describe("InquiryFormSchema", () => {
  it("acepta una consulta valida con telefono vacio", () => {
    expect(InquiryFormSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ["nombre vacio", { name: "" }, "name"],
    ["email malo", { email: "no-es-email" }, "email"],
    ["telefono invalido", { phone: "abc" }, "phone"],
    ["mensaje corto", { message: "hola" }, "message"],
    ["mensaje largo", { message: "x".repeat(2001) }, "message"],
    ["sin consentimiento", { consent: false }, "consent"],
  ])("rechaza %s", (_name, patch, field) => {
    const result = InquiryFormSchema.safeParse({ ...valid, ...patch });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path[0])).toContain(field);
  });

  it("acepta un telefono con formato de persona", () => {
    expect(InquiryFormSchema.safeParse({ ...valid, phone: "+54 3751 61-3750" }).success).toBe(true);
  });
});

describe("toRequestBody", () => {
  it("recorta, compacta el telefono, fija consent y omite el telefono vacio", () => {
    const body = toRequestBody(InquiryInputSchema.parse({ ...valid, turnstileToken: "tok" }));
    expect(body).toEqual({
      name: "Ana Pérez",
      email: "ana@example.com",
      message: valid.message,
      consent: true,
      website: "",
      turnstileToken: "tok",
    });
    const withPhone = toRequestBody(
      InquiryInputSchema.parse({ ...valid, phone: "+54 3751 61-3750", turnstileToken: "tok" }),
    );
    expect(withPhone.phone).toBe("+543751613750");
  });

  it("exige el token de Turnstile", () => {
    expect(InquiryInputSchema.safeParse({ ...valid, turnstileToken: "" }).success).toBe(false);
  });
});
