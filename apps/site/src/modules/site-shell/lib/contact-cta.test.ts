import { describe, expect, it } from "vitest";
import { contactCta } from "./contact-cta";

describe("contactCta: destino del boton de contacto de la cabecera", () => {
  it("WhatsApp primero", () => {
    expect(contactCta({ whatsapp: "+5493434123456", phone: "+5493434000000", social: {} })).toEqual(
      {
        href: "https://wa.me/5493434123456",
        external: true,
      },
    );
  });

  it("sin WhatsApp, el telefono", () => {
    expect(contactCta({ phone: "+5493434000000", social: {} })).toEqual({
      href: "tel:+5493434000000",
      external: false,
    });
  });

  it("sin canales pero con direccion, la seccion de contacto del pie", () => {
    expect(contactCta({ address: "San Martín 120", social: {} })).toEqual({
      href: "#contacto",
      external: false,
    });
  });

  it("sin nada que mostrar no hay boton", () => {
    expect(contactCta({ social: {} })).toBeNull();
  });
});
