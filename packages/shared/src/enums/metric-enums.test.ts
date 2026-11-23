import { describe, expect, it } from "vitest";
import {
  BEACON_EVENT_TYPES,
  BeaconEventTypeSchema,
  DEVICE_TYPES,
  DeviceTypeSchema,
  METRIC_EVENT_TYPES,
  METRIC_REJECTION_LAYER,
  METRIC_REJECTION_REASONS,
  MetricEventTypeSchema,
  MetricRejectionReasonSchema,
} from "./index.js";

describe("enums de métricas (M6-01)", () => {
  it("MetricEventType: los 12 tipos de D3 (siguen todos, en orden) más `post_interaction` (M7-01) y `search_impression` (D34), expand", () => {
    const original = [
      "page_view",
      "section_view",
      "property_view",
      "post_view",
      "whatsapp_click",
      "instagram_click",
      "phone_click",
      "contact_click",
      "property_share",
      "post_share",
      "lead_submit",
      "search",
    ];
    expect(
      [...METRIC_EVENT_TYPES].filter((t) => t !== "post_interaction" && t !== "search_impression"),
    ).toEqual(original);
    expect(METRIC_EVENT_TYPES).toHaveLength(14);
    expect(MetricEventTypeSchema.safeParse("search_impression").success).toBe(true);
    expect(MetricEventTypeSchema.safeParse("post_interaction").success).toBe(true);
    expect(MetricEventTypeSchema.safeParse("search").success).toBe(true);
    const bad = MetricEventTypeSchema.safeParse("scroll");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El tipo de evento no es válido");
  });

  it("BeaconEventType: los de D3 menos `search`, y todos son MetricEventType", () => {
    expect(BEACON_EVENT_TYPES).toHaveLength(METRIC_EVENT_TYPES.length - 1);
    for (const t of BEACON_EVENT_TYPES)
      expect(MetricEventTypeSchema.safeParse(t).success).toBe(true);
    expect(BeaconEventTypeSchema.safeParse("search").success).toBe(false);
    expect(BeaconEventTypeSchema.safeParse("page_view").success).toBe(true);
  });

  it("DeviceType: móvil, tableta y escritorio", () => {
    expect([...DEVICE_TYPES]).toEqual(["mobile", "tablet", "desktop"]);
    expect(DeviceTypeSchema.safeParse("desktop").success).toBe(true);
    expect(DeviceTypeSchema.safeParse("tv").success).toBe(false);
  });

  it("MetricRejectionReason: una por capa del filtro que corre en la API", () => {
    expect([...METRIC_REJECTION_REASONS]).toEqual([
      "invalid_payload",
      "bot_user_agent",
      "visitor_rate_exceeded",
      "spam_referrer",
      "duplicate",
      "lead_honeypot",
      "lead_turnstile",
      "lead_rate_limited",
    ]);
    expect(MetricRejectionReasonSchema.safeParse("duplicate").success).toBe(true);
    expect(MetricRejectionReasonSchema.safeParse("lead_honeypot").success).toBe(true);
    expect(MetricRejectionReasonSchema.safeParse("lead_turnstile").success).toBe(true);
    expect(MetricRejectionReasonSchema.safeParse("lead_rate_limited").success).toBe(true);
    expect(MetricRejectionReasonSchema.safeParse("captcha").success).toBe(false);
    for (const reason of METRIC_REJECTION_REASONS) {
      expect(METRIC_REJECTION_LAYER, reason).toHaveProperty(reason);
    }
  });
});
