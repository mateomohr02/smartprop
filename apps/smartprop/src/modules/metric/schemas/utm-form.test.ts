import { describe, expect, it } from "vitest";
import { HOME_DESTINATION, UtmFormResolverSchema } from "./utm-form.schema";

const LISTING = "00000000-0000-4000-8000-000000000001";

const parse = (over: Record<string, string> = {}) =>
  UtmFormResolverSchema.safeParse({
    destination: HOME_DESTINATION,
    placement: "instagram_bio",
    campaign: "",
    ...over,
  });

describe("formulario de links con UTM (schema compartido)", () => {
  it("home + bio de Instagram sin campana: pedido valido, sin campana", () => {
    const result = parse();
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      destination: { kind: "home" },
      placement: "instagram_bio",
    });
  });

  it("una publicacion y una campana valida (se normaliza a minusculas)", () => {
    const result = parse({ destination: LISTING, campaign: "  Loteo-Norte " });
    expect(result.data).toEqual({
      destination: { kind: "listing", listingId: LISTING },
      placement: "instagram_bio",
      campaign: "loteo-norte",
    });
  });

  it.each([
    ["con espacio", "loteo norte"],
    ["con acento", "otoño"],
    ["con simbolos", "a&b=c"],
    ["con HTML", "<script>alert(1)</script>"],
    ["que empieza con guion", "-norte"],
    ["demasiado larga", "a".repeat(65)],
  ])("campana %s: invalida", (_name, campaign) => {
    const result = parse({ campaign });
    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.path[0] === "campaign")).toBe(true);
  });

  it("destino que no es la home ni un id: invalido", () => {
    expect(parse({ destination: "https://evil.example" }).success).toBe(false);
    expect(parse({ destination: "" }).success).toBe(false);
  });

  it("lugar que no existe: invalido", () => {
    expect(parse({ placement: "facebook_ads" }).success).toBe(false);
  });
});
