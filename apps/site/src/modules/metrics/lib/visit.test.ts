import type { BeaconEvent } from "@smartprop/shared/metrics";
import { describe, expect, it } from "vitest";
import { resolveVisit, withVisitSignals, SIGNAL_CARRIER_TYPES } from "./visit";

const HOST = "inmo.example";
const LISTING = "5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e1f";
const POST = "6c8f2d3f-0b4e-4f90-9d72-3e5b7c9d1f20";
const env = (over: Partial<Parameters<typeof resolveVisit>[0]> = {}) => ({
  initialPage: true,
  search: "",
  referrer: "",
  hostname: HOST,
  navigationType: "navigate" as string | undefined,
  ...over,
});
const base = { pageType: "property_detail", locale: "es" } as const;
const propertyView: BeaconEvent = { ...base, type: "property_view", listingId: LISTING };

describe("resolveVisit (D33/D34): las senales de la entrada, en memoria", () => {
  it("entrada con utm_campaign: guarda las senales de la entrada", () => {
    const visit = resolveVisit(env({ search: "?utm_source=instagram&utm_campaign=loteo-norte" }));
    expect(visit).toEqual({
      entry: true,
      signals: { utm: { source: "instagram", campaign: "loteo-norte" } },
    });
  });

  it("entrada con referrer externo: guarda el host del referrer", () => {
    expect(
      resolveVisit(env({ referrer: "https://www.google.com/search?q=casas" })).signals,
    ).toEqual({ referrerHost: "www.google.com" });
  });

  it("entrada directa: es entrada sin origen que informar ({})", () => {
    expect(resolveVisit(env())).toEqual({ entry: true, signals: {} });
  });

  it("recarga: no es entrada y no hay senales, aunque la URL traiga UTM", () => {
    expect(
      resolveVisit(env({ navigationType: "reload", search: "?utm_campaign=loteo-norte" })),
    ).toEqual({ entry: false, signals: undefined });
  });

  it("atras/adelante y referrer interno: sin senales", () => {
    expect(
      resolveVisit(env({ navigationType: "back_forward", search: "?utm_campaign=x" })).signals,
    ).toBeUndefined();
    expect(
      resolveVisit(env({ referrer: `https://${HOST}/propiedades`, search: "?utm_campaign=x" }))
        .signals,
    ).toBeUndefined();
  });
});

describe("withVisitSignals: las senales de la entrada acompanan a los eventos posteriores", () => {
  const visit = resolveVisit(env({ search: "?utm_campaign=loteo-norte" }));
  const signals = { utm: { campaign: "loteo-norte" } };

  it("la entrada con utm_campaign hace que el property_view posterior lleve esas senales", () => {
    expect(withVisitSignals(propertyView, visit)).toEqual({ ...propertyView, signals });
  });

  it("lo mismo para page_view interno, property_share, section_view y los eventos de nota", () => {
    const events: BeaconEvent[] = [
      { ...base, type: "page_view", entry: false },
      { ...base, type: "property_share", listingId: LISTING },
      { ...base, type: "section_view", section: "hero" },
      { pageType: "post_detail", locale: "es", type: "post_view", postId: POST },
      { pageType: "post_detail", locale: "es", type: "post_share", postId: POST },
      { pageType: "post_detail", locale: "es", type: "post_interaction", postId: POST },
    ];
    for (const event of events) {
      expect(withVisitSignals(event, visit), event.type).toEqual({ ...event, signals });
    }
  });

  it("search_impression NO las lleva", () => {
    const impression: BeaconEvent = {
      type: "search_impression",
      pageType: "listing",
      locale: "es",
      listingIds: [LISTING],
    };
    expect(SIGNAL_CARRIER_TYPES.has("search_impression")).toBe(false);
    expect(withVisitSignals(impression, visit)).toBe(impression);
  });

  it("los clicks de contacto tampoco (solo los tipos pedidos)", () => {
    const click: BeaconEvent = { ...base, type: "whatsapp_click", listingId: LISTING };
    expect(withVisitSignals(click, visit)).toBe(click);
  });

  it("una recarga: el property_view no lleva senales", () => {
    const reload = resolveVisit(env({ navigationType: "reload", search: "?utm_campaign=x" }));
    expect(withVisitSignals(propertyView, reload)).toBe(propertyView);
  });

  it("una entrada directa ({}) no agrega un objeto vacio", () => {
    expect(withVisitSignals(propertyView, resolveVisit(env()))).toBe(propertyView);
  });

  it("sin visita calculada no hay nada que agregar", () => {
    expect(withVisitSignals(propertyView, undefined)).toBe(propertyView);
  });

  it("no pisa unas senales que el evento ya lleva (el page_view de entrada)", () => {
    const entryView: BeaconEvent = {
      ...base,
      type: "page_view",
      entry: true,
      signals: { referrerHost: "www.google.com" },
    };
    expect(withVisitSignals(entryView, visit)).toBe(entryView);
  });

  it("el evento con senales sigue siendo valido para el contrato del beacon", async () => {
    const { BeaconEventSchema } = await import("@smartprop/shared/metrics");
    expect(BeaconEventSchema.safeParse(withVisitSignals(propertyView, visit)).success).toBe(true);
  });
});
