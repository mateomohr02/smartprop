import { BeaconEventSchema } from "@smartprop/shared/metrics";
import { describe, expect, it } from "vitest";
import { buildClickEvent } from "./runtime";

const POST = "3f2b8c1e-6d1a-4a0e-9d6c-0a1b2c3d4e5f";
const LISTING = "9a7e2c44-1b3d-4c55-8e66-7f8091a2b3c4";

describe("clicks del beacon en la nota del blog (D5, S5)", () => {
  const post = { pageType: "post_detail", locale: "es", postId: POST } as const;

  it.each(["post_interaction", "post_share"])(
    "%s lleva el postId y valida con el contrato",
    (type) => {
      const event = buildClickEvent(post, type);
      expect(event).toEqual({ pageType: "post_detail", locale: "es", type, postId: POST });
      expect(BeaconEventSchema.safeParse(event).success).toBe(true);
    },
  );

  it("un evento de nota sin postId no se manda", () => {
    expect(buildClickEvent({ pageType: "blog", locale: "es" }, "post_share")).toBeNull();
  });

  it("un click de propiedad en el detalle de una propiedad sigue llevando listingId y no postId", () => {
    const event = buildClickEvent(
      { pageType: "property_detail", locale: "es", listingId: LISTING },
      "whatsapp_click",
    );
    expect(event).toMatchObject({ type: "whatsapp_click", listingId: LISTING });
    expect(event).not.toHaveProperty("postId");
    expect(BeaconEventSchema.safeParse(event).success).toBe(true);
  });

  it("otros clicks en una nota (WhatsApp del pie) no llevan ni postId ni listingId", () => {
    const event = buildClickEvent(post, "whatsapp_click");
    expect(event).not.toHaveProperty("postId");
    expect(event).not.toHaveProperty("listingId");
    expect(BeaconEventSchema.safeParse(event).success).toBe(true);
  });

  it("un data-track desconocido no genera evento", () => {
    expect(buildClickEvent(post, "algo_raro")).toBeNull();
  });
});
