import { describe, expect, it } from "vitest";
import {
  CreateTenantFormResolverSchema,
  EMPTY_CREATE_TENANT,
  SenderFormResolverSchema,
  StatusFormResolverSchema,
  UpdateTenantFormResolverSchema,
  changedFields,
} from "./tenant-forms.schema";

describe("alta de inmobiliaria · formulario", () => {
  const valid = { ...EMPTY_CREATE_TENANT, slug: "mohr", domain: "inmobiliariamohr.com.ar" };

  it("acepta lo minimo: identificador, dominio, zona y tanda; los datos legales vacios no viajan", () => {
    const parsed = CreateTenantFormResolverSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        slug: "mohr",
        domain: "inmobiliariamohr.com.ar",
        timezone: "America/Argentina/Cordoba",
        wave: 1,
      });
    }
  });

  it("no tiene campos de personas (SEC-15): ni el titular ni su email forman parte del formulario ni del payload", () => {
    expect(Object.keys(EMPTY_CREATE_TENANT).sort()).toEqual(
      ["brokerLicense", "cuit", "domain", "legalName", "slug", "timezone", "wave"].sort(),
    );
    // Un campo ajeno (p. ej. el email del dueño) no llega al payload: el formulario lo descarta.
    const parsed = CreateTenantFormResolverSchema.safeParse({ ...valid, ownerEmail: "a@b.co" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect("ownerEmail" in parsed.data).toBe(false);
  });

  it.each([
    ["slug reservado", { slug: "admin" }, "reservado"],
    ["slug con guion al borde", { slug: "-mohr" }, "guion"],
    ["dominio vercel.app", { domain: "mohr.vercel.app" }, "dominio propio"],
    ["CUIT con digito verificador malo", { cuit: "30-12345678-9" }, "CUIT"],
  ])("%s: error de campo en español", (_name, patch, text) => {
    const parsed = CreateTenantFormResolverSchema.safeParse({ ...valid, ...patch });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(parsed.error.issues.map((i) => i.message).join(" ")).toContain(text);
  });
});

describe("edicion de datos · solo viaja lo que cambio", () => {
  const initial = {
    domain: "inmo1.com.ar",
    timezone: "America/Argentina/Cordoba",
    wave: "0",
    legalName: "Inmobiliaria Uno SRL",
    cuit: "30123456781",
    brokerLicense: "",
  };

  it("sin cambios: nada para enviar; el CUIT con guiones es el mismo dato", () => {
    const parsed = UpdateTenantFormResolverSchema.parse({ ...initial, cuit: "30-12345678-1" });
    expect(changedFields(parsed as Record<string, unknown>, initial)).toEqual({});
  });

  it("cambiar el dominio y borrar la razon social: solo esos dos campos, el borrado como null", () => {
    const parsed = UpdateTenantFormResolverSchema.parse({
      ...initial,
      domain: "otrodominio.com.ar",
      legalName: "",
    });
    expect(changedFields(parsed as Record<string, unknown>, initial)).toEqual({
      domain: "otrodominio.com.ar",
      legalName: null,
    });
  });
});

describe("cambio de estado · formulario", () => {
  it("exige un estado de la lista y un motivo de 10 caracteres o mas", () => {
    const empty = StatusFormResolverSchema.safeParse({ to: "", note: "" });
    expect(empty.success).toBe(false);
    const short = StatusFormResolverSchema.safeParse({ to: "blocked", note: "corto" });
    expect(short.success).toBe(false);
    if (!short.success) expect(short.error.issues[0]?.message).toContain("mínimo 10");
    const ok = StatusFormResolverSchema.parse({ to: "blocked", note: "Falta de pago confirmada" });
    expect(ok).toEqual({ to: "blocked", reason: "admin_action", note: "Falta de pago confirmada" });
  });

  it("no acepta estados que solo mueve el sistema (past_due, purged, provisioning)", () => {
    for (const to of ["past_due", "purged", "provisioning"]) {
      expect(StatusFormResolverSchema.safeParse({ to, note: "Motivo suficiente" }).success).toBe(
        false,
      );
    }
  });
});

describe("remitente de email · formulario", () => {
  it("un Reply-To vacio es null; un nombre con caracteres de cabecera se rechaza", () => {
    const ok = SenderFormResolverSchema.parse({
      fromAddress: "consultas@inmo1.com.ar",
      fromName: "Inmobiliaria Uno",
      replyTo: "",
    });
    expect(ok.replyTo).toBeNull();
    const bad = SenderFormResolverSchema.safeParse({
      fromAddress: "consultas@inmo1.com.ar",
      fromName: "Uno <x@y.co>",
      replyTo: "",
    });
    expect(bad.success).toBe(false);
  });
});
