import { describe, expect, it } from "vitest";
import { PublicAmenitiesDtoSchema, PublicAmenitiesQuerySchema } from "./amenities.dto.js";
import { PublicRefSchema } from "./listing.dto.js";

describe("D32: GET /public/amenities (contrato)", () => {
  it("válido: lista de nombre y slug (la misma forma que PublicRefSchema), también vacía", () => {
    expect(PublicAmenitiesDtoSchema.safeParse({ amenities: [] }).success).toBe(true);
    const ok = {
      amenities: [
        { name: "Pileta", slug: "pileta" },
        { name: "SUM", slug: "sum" },
      ],
    };
    expect(PublicAmenitiesDtoSchema.safeParse(ok).success).toBe(true);
    for (const item of ok.amenities) expect(PublicRefSchema.safeParse(item).success).toBe(true);
  });

  it("inválido: sin la lista, o con un slug que no es de catálogo, o sin nombre", () => {
    expect(PublicAmenitiesDtoSchema.safeParse({}).success).toBe(false);
    expect(
      PublicAmenitiesDtoSchema.safeParse({ amenities: [{ name: "X", slug: "Con Espacios" }] })
        .success,
    ).toBe(false);
    expect(PublicAmenitiesDtoSchema.safeParse({ amenities: [{ slug: "pileta" }] }).success).toBe(
      false,
    );
  });

  it("lista blanca: descarta cualquier campo extra (id, conteo, tenant)", () => {
    const parsed = PublicAmenitiesDtoSchema.parse({
      amenities: [{ name: "Pileta", slug: "pileta", id: "x", count: 3, tenantId: "t" }],
    });
    expect(parsed.amenities[0]).toEqual({ name: "Pileta", slug: "pileta" });
  });

  it("query: locale opcional y validado", () => {
    expect(PublicAmenitiesQuerySchema.safeParse({}).success).toBe(true);
    expect(PublicAmenitiesQuerySchema.safeParse({ locale: "pt" }).success).toBe(true);
    expect(PublicAmenitiesQuerySchema.safeParse({ locale: "xx" }).success).toBe(false);
  });
});
