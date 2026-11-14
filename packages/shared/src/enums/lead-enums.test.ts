import { describe, expect, it } from "vitest";
import {
  LEAD_ACTIVITY_TYPES,
  LEAD_LOST_REASONS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_TRANSITION_TARGETS,
  LeadActivityTypeSchema,
  LeadLostReasonSchema,
  LeadSourceSchema,
  LeadStatusSchema,
  LeadTransitionTargetSchema,
  MANUAL_ACTIVITY_TYPES,
  MANUAL_LEAD_SOURCES,
  METRIC_PAGE_TYPES,
  ManualActivityTypeSchema,
  ManualLeadSourceSchema,
  MetricPageTypeSchema,
  TRAFFIC_CHANNELS,
  TRAFFIC_PLATFORMS,
  TrafficChannelSchema,
  TrafficPlatformSchema,
  VISIT_STATUSES,
  VisitStatusSchema,
} from "./index.js";

describe("enums de leads (M5-01)", () => {
  it("LeadStatus: estados de L04, sin `anonymized` ni `seen`", () => {
    expect([...LEAD_STATUSES]).toEqual([
      "new",
      "contacted",
      "visit_scheduled",
      "visited",
      "negotiating",
      "won",
      "lost",
    ]);
    expect([...LEAD_TRANSITION_TARGETS]).toEqual([
      "contacted",
      "visit_scheduled",
      "visited",
      "negotiating",
      "won",
      "lost",
    ]);
    expect(LeadStatusSchema.safeParse("lost").success).toBe(true);
    const bad = LeadStatusSchema.safeParse("anonymized");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El estado del lead no es válido");
    expect(LeadTransitionTargetSchema.safeParse("new").success).toBe(false);
  });

  it("LeadLostReason: los seis motivos de D6", () => {
    expect([...LEAD_LOST_REASONS]).toEqual([
      "price",
      "location",
      "financing",
      "no_response",
      "went_elsewhere",
      "other",
    ]);
    expect(LeadLostReasonSchema.safeParse("price").success).toBe(true);
    expect(LeadLostReasonSchema.safeParse("precio").success).toBe(false);
  });

  it("LeadSource: formulario y tres cargas manuales; `form` no es manual", () => {
    expect([...LEAD_SOURCES]).toEqual(["form", "manual_whatsapp", "manual_phone", "manual_office"]);
    expect([...MANUAL_LEAD_SOURCES]).toEqual(["manual_whatsapp", "manual_phone", "manual_office"]);
    expect(LeadSourceSchema.safeParse("form").success).toBe(true);
    expect(ManualLeadSourceSchema.safeParse("form").success).toBe(false);
  });

  it("LeadActivityType: seis tipos; solo `note` y `call` son manuales", () => {
    expect([...LEAD_ACTIVITY_TYPES]).toEqual([
      "inquiry",
      "note",
      "call",
      "status_change",
      "visit",
      "email",
    ]);
    expect([...MANUAL_ACTIVITY_TYPES]).toEqual(["note", "call"]);
    expect(LeadActivityTypeSchema.safeParse("email").success).toBe(true);
    expect(ManualActivityTypeSchema.safeParse("email").success).toBe(false);
  });

  it("VisitStatus", () => {
    expect([...VISIT_STATUSES]).toEqual(["scheduled", "completed", "canceled"]);
    expect(VisitStatusSchema.safeParse("scheduled").success).toBe(true);
    expect(VisitStatusSchema.safeParse("done").success).toBe(false);
  });

  it("atribución de D3: 9 canales, plataformas con `other`, 9 tipos de página", () => {
    expect([...TRAFFIC_CHANNELS]).toEqual([
      "organic_search",
      "paid_search",
      "organic_social",
      "paid_social",
      "ai_assistant",
      "referral",
      "email",
      "messaging",
      "direct",
    ]);
    expect([...TRAFFIC_PLATFORMS]).toEqual([
      "google",
      "bing",
      "instagram",
      "facebook",
      "tiktok",
      "chatgpt",
      "perplexity",
      "gemini",
      "copilot",
      "claude",
      "whatsapp",
      "other",
    ]);
    expect([...METRIC_PAGE_TYPES]).toEqual([
      "home",
      "listing",
      "property_detail",
      "blog",
      "post_detail",
      "services",
      "about",
      "contact",
      "legal",
    ]);
    expect(TrafficChannelSchema.safeParse("direct").success).toBe(true);
    expect(TrafficChannelSchema.safeParse("tv").success).toBe(false);
    expect(TrafficPlatformSchema.safeParse("myspace").success).toBe(false);
    expect(MetricPageTypeSchema.safeParse("checkout").success).toBe(false);
  });
});
