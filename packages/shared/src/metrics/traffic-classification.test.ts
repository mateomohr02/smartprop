import { describe, expect, it } from "vitest";
import { ID } from "../collect-keys.fixtures.js";
import { UTM_PARAM_REGEX, type TrafficSignals } from "../common/traffic-signals.schema.js";
import {
  TRAFFIC_CHANNELS,
  UTM_PLACEMENTS,
  UTM_PLACEMENT_LABELS,
  UtmLinkRequestSchema,
  UtmLinkResponseSchema,
  appendUtmParams,
  buildUtmParams,
  classifyReferrerHost,
  classifyTraffic,
  type UtmPlacement,
} from "./index.js";

const utm = (u: TrafficSignals["utm"]): TrafficSignals => ({ utm: u });

describe("clasificación del origen del tráfico (D3)", () => {
  it("MET-03: un link de 'Bio de Instagram' (UTM del generador) es organic_social / instagram", () => {
    expect(classifyTraffic(utm({ source: "instagram", medium: "social", content: "bio" }))).toEqual(
      { channel: "organic_social", platform: "instagram", campaign: null },
    );
  });

  it("MET-04: utm_source=chatgpt.com es ai_assistant / chatgpt", () => {
    expect(classifyTraffic(utm({ source: "chatgpt.com" }))).toEqual({
      channel: "ai_assistant",
      platform: "chatgpt",
      campaign: null,
    });
  });

  it("MET-04: el referrer perplexity.ai es ai_assistant / perplexity", () => {
    expect(classifyTraffic({ referrerHost: "perplexity.ai" })).toEqual({
      channel: "ai_assistant",
      platform: "perplexity",
      campaign: null,
    });
    expect(classifyTraffic({ referrerHost: "www.perplexity.ai" }).platform).toBe("perplexity");
  });

  it("reconoce los demás asistentes de IA por referrer", () => {
    const cases: Array<[string, string]> = [
      ["chatgpt.com", "chatgpt"],
      ["chat.openai.com", "chatgpt"],
      ["gemini.google.com", "gemini"],
      ["copilot.microsoft.com", "copilot"],
      ["claude.ai", "claude"],
    ];
    for (const [host, platform] of cases) {
      expect(classifyTraffic({ referrerHost: host }), host).toMatchObject({
        channel: "ai_assistant",
        platform,
      });
    }
  });

  it("orden de D3: el UTM manda sobre el click id y el click id sobre el referrer", () => {
    expect(
      classifyTraffic({
        utm: { source: "newsletter", medium: "email" },
        clickId: "gclid",
        referrerHost: "google.com",
      }),
    ).toEqual({ channel: "email", platform: null, campaign: null });
    expect(classifyTraffic({ clickId: "gclid", referrerHost: "instagram.com" })).toEqual({
      channel: "paid_search",
      platform: "google",
      campaign: null,
    });
    expect(classifyTraffic({ clickId: "ttclid" })).toEqual({
      channel: "paid_social",
      platform: "tiktok",
      campaign: null,
    });
  });

  it("anuncios por UTM: cpc de buscador es paid_search; cpc de red social es paid_social", () => {
    expect(classifyTraffic(utm({ source: "google", medium: "cpc" }))).toMatchObject({
      channel: "paid_search",
      platform: "google",
    });
    expect(classifyTraffic(utm({ source: "instagram", medium: "cpc" }))).toMatchObject({
      channel: "paid_social",
      platform: "instagram",
    });
    expect(classifyTraffic(utm({ source: "facebook", medium: "paid_social" }))).toMatchObject({
      channel: "paid_social",
      platform: "facebook",
    });
    expect(classifyTraffic(utm({ source: "google", medium: "organic" }))).toMatchObject({
      channel: "organic_search",
    });
  });

  it("referrers de buscadores y redes", () => {
    expect(classifyTraffic({ referrerHost: "www.google.com.ar" })).toMatchObject({
      channel: "organic_search",
      platform: "google",
    });
    expect(classifyTraffic({ referrerHost: "google.com.br" }).platform).toBe("google");
    expect(classifyTraffic({ referrerHost: "bing.com" })).toMatchObject({
      channel: "organic_search",
      platform: "bing",
    });
    expect(classifyTraffic({ referrerHost: "l.instagram.com" })).toMatchObject({
      channel: "organic_social",
      platform: "instagram",
    });
    expect(classifyTraffic({ referrerHost: "m.facebook.com" })).toMatchObject({
      channel: "organic_social",
      platform: "facebook",
    });
    expect(classifyTraffic({ referrerHost: "wa.me" })).toMatchObject({
      channel: "messaging",
      platform: "whatsapp",
    });
  });

  it("Gemini no se confunde con el buscador de Google; un subdominio de Google sin regla es referral", () => {
    expect(classifyReferrerHost("gemini.google.com")?.platform).toBe("gemini");
    expect(classifyReferrerHost("mail.google.com")).toBeNull();
    expect(classifyTraffic({ referrerHost: "mail.google.com" })).toEqual({
      channel: "referral",
      platform: "other",
      campaign: null,
    });
  });

  it("un sitio cualquiera es referral / other; sin señales es direct", () => {
    expect(classifyTraffic({ referrerHost: "inmuebles-del-sur.com.ar" })).toEqual({
      channel: "referral",
      platform: "other",
      campaign: null,
    });
    expect(classifyTraffic({})).toEqual({ channel: "direct", platform: null, campaign: null });
    expect(classifyTraffic(undefined)).toEqual({
      channel: "direct",
      platform: null,
      campaign: null,
    });
  });

  it("un referrer propio (con o sin www) no es un origen: queda como direct", () => {
    const own = { ownHosts: ["inmobiliariamohr.com.ar"] };
    expect(classifyTraffic({ referrerHost: "www.inmobiliariamohr.com.ar" }, own).channel).toBe(
      "direct",
    );
    expect(classifyTraffic({ referrerHost: "inmobiliariamohr.com.ar" }, own).channel).toBe(
      "direct",
    );
    expect(classifyTraffic({ referrerHost: "otra.com.ar" }, own).channel).toBe("referral");
  });

  it("la campaña sale de utm_campaign en minúsculas y se conserva aunque el canal salga del referrer", () => {
    expect(
      classifyTraffic({
        utm: { source: "instagram", medium: "social", campaign: "Loteo-Norte" },
      }).campaign,
    ).toBe("loteo-norte");
    expect(
      classifyTraffic({ utm: { campaign: "Loteo-Norte" }, referrerHost: "google.com" }),
    ).toEqual({ channel: "organic_search", platform: "google", campaign: "loteo-norte" });
  });

  it("un origen UTM desconocido es referral / other; un medio sin origen se clasifica por el medio", () => {
    expect(classifyTraffic(utm({ source: "revista-casas", medium: "banner" }))).toEqual({
      channel: "referral",
      platform: "other",
      campaign: null,
    });
    expect(classifyTraffic(utm({ medium: "email" }))).toEqual({
      channel: "email",
      platform: null,
      campaign: null,
    });
  });

  it("siempre devuelve un canal de la lista de D3", () => {
    const samples: TrafficSignals[] = [
      {},
      { clickId: "gclid" },
      { utm: { source: "x", medium: "y" } },
      { referrerHost: "z.com" },
      { utm: { medium: "whatsapp" } },
    ];
    for (const s of samples) expect(TRAFFIC_CHANNELS).toContain(classifyTraffic(s).channel);
  });
});

describe("generador de links con UTM (P7)", () => {
  const EXPECTED: Record<UtmPlacement, { channel: string; platform: string | null }> = {
    instagram_bio: { channel: "organic_social", platform: "instagram" },
    instagram_story: { channel: "organic_social", platform: "instagram" },
    tiktok: { channel: "organic_social", platform: "tiktok" },
    whatsapp_status: { channel: "messaging", platform: "whatsapp" },
    email: { channel: "email", platform: null },
  };

  it("cada lugar de compartir se clasifica en el canal y la plataforma esperados (MET-03)", () => {
    for (const placement of UTM_PLACEMENTS) {
      const params = Object.fromEntries(buildUtmParams(placement, "loteo-norte"));
      const result = classifyTraffic({
        utm: {
          source: params.utm_source,
          medium: params.utm_medium,
          campaign: params.utm_campaign,
          content: params.utm_content,
        },
      });
      expect(result, placement).toEqual({ ...EXPECTED[placement], campaign: "loteo-norte" });
    }
  });

  it("hay una etiqueta en español por cada lugar", () => {
    expect(UTM_PLACEMENT_LABELS.instagram_bio).toBe("Bio de Instagram");
    for (const p of UTM_PLACEMENTS) expect(UTM_PLACEMENT_LABELS[p].length).toBeGreaterThan(0);
  });

  it("el link de la bio de Instagram es el del prototipo", () => {
    const url = appendUtmParams(
      "https://inmobiliariamohr.com.ar/venta/casa-3-dormitorios",
      buildUtmParams("instagram_bio"),
    );
    expect(url).toBe(
      "https://inmobiliariamohr.com.ar/venta/casa-3-dormitorios?utm_source=instagram&utm_medium=social&utm_content=bio",
    );
  });

  it("conserva la query y el fragmento, y reemplaza los UTM que ya traía", () => {
    const url = appendUtmParams(
      "https://x.com.ar/propiedades?operacion=venta&utm_source=viejo&utm_medium=viejo#mapa",
      buildUtmParams("email", "novedades"),
    );
    expect(url).toBe(
      "https://x.com.ar/propiedades?operacion=venta&utm_source=email&utm_medium=email&utm_campaign=novedades#mapa",
    );
  });

  it("la solicitud acepta home o una publicación, un lugar y una campaña opcional", () => {
    expect(
      UtmLinkRequestSchema.safeParse({ destination: { kind: "home" }, placement: "tiktok" })
        .success,
    ).toBe(true);
    const r = UtmLinkRequestSchema.safeParse({
      destination: { kind: "listing", listingId: ID.a },
      placement: "instagram_bio",
      campaign: " Loteo-Norte ",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.campaign).toBe("loteo-norte");
    expect(
      UtmLinkRequestSchema.safeParse({
        destination: { kind: "home" },
        placement: "tiktok",
        campaign: "",
      }).success,
    ).toBe(true);
  });

  it("la solicitud rechaza destino, lugar y campaña inválidos", () => {
    const base = { destination: { kind: "home" }, placement: "tiktok" };
    expect(UtmLinkRequestSchema.safeParse({ ...base, placement: "youtube" }).success).toBe(false);
    expect(UtmLinkRequestSchema.safeParse({ ...base, destination: { kind: "blog" } }).success).toBe(
      false,
    );
    expect(
      UtmLinkRequestSchema.safeParse({
        ...base,
        destination: { kind: "listing", listingId: "casa" },
      }).success,
    ).toBe(false);
    for (const campaign of ["con espacios", "ñandú", "a&b=c", "x".repeat(65)]) {
      expect(UtmLinkRequestSchema.safeParse({ ...base, campaign }).success, campaign).toBe(false);
    }
  });

  it("la respuesta del generador es { success, data: { url } } con una URL válida", () => {
    const ok = { status: "success", data: { url: "https://mohr.com.ar/?utm_source=tiktok" } };
    expect(UtmLinkResponseSchema.safeParse(ok).success).toBe(true);
    expect(
      UtmLinkResponseSchema.safeParse({ status: "success", data: { url: "no es url" } }).success,
    ).toBe(false);
    expect(UtmLinkResponseSchema.safeParse({ status: "success", data: {} }).success).toBe(false);
  });

  it("la campaña del generador es un subconjunto de la regla del evento (UTM_PARAM_REGEX)", () => {
    // Todo lo que el generador acepta (ya normalizado) cumple la regla del evento: un link propio nunca se descarta.
    for (const campaign of ["loteo-norte", "a", "0-9_x", "x".repeat(64), " Loteo-Norte "]) {
      const r = UtmLinkRequestSchema.safeParse({
        destination: { kind: "home" },
        placement: "tiktok",
        campaign,
      });
      expect(r.success, campaign).toBe(true);
      if (r.success) expect(UTM_PARAM_REGEX.test(r.data.campaign ?? ""), campaign).toBe(true);
    }
    // La inversa no vale: el evento acepta valores externos que el generador rechaza.
    for (const external of ["Loteo.Norte", "oferta~2026", "con espacios", "x".repeat(100)]) {
      expect(UTM_PARAM_REGEX.test(external), external).toBe(true);
      expect(
        UtmLinkRequestSchema.safeParse({
          destination: { kind: "home" },
          placement: "tiktok",
          campaign: external,
        }).success,
        external,
      ).toBe(false);
    }
  });
});
