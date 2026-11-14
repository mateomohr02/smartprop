import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { collectKeys, ID } from "../collect-keys.fixtures.js";
import {
  ConsentDtoSchema,
  ContactDtoSchema,
  LeadActivityDtoSchema,
  LeadDetailDtoSchema,
  LeadEmailPayloadSchema,
  LeadListDtoSchema,
  LeadListItemDtoSchema,
  PublicLeadRequestSchema,
  PublicLeadResponseDataSchema,
  VisitDtoSchema,
  leadEmailIdempotencyKey,
} from "./index.js";

const at = "2026-11-14T13:00:00.000Z";
const user = { id: ID.b, name: "Mateo" };

const listItem = {
  id: ID.a,
  contact: { id: ID.c, name: "Laura Gómez" },
  listing: { id: ID.d, title: "Casa 3 dormitorios con pileta" },
  source: "form",
  channel: "organic_search",
  platform: "google",
  campaign: null,
  assignedUser: user,
  status: "new",
  lostReason: null,
  seenAt: null,
  firstResponseAt: null,
  createdAt: at,
  updatedAt: at,
};

const detail = {
  ...listItem,
  contact: {
    id: ID.c,
    name: "Laura Gómez",
    email: "laura@example.com",
    phone: "+5493434123456",
    anonymizedAt: null,
  },
  landingPageType: "property_detail",
  locale: "es",
  consent: { textVersion: 3, acceptedAt: at },
  activities: [
    {
      id: ID.a,
      type: "inquiry",
      body: "Hola, ¿acepta permuta?",
      data: { source: "form" },
      user: null,
      createdAt: at,
    },
    {
      id: ID.b,
      type: "email",
      body: null,
      data: { template: "lead_visitor_confirmation", recipient: "visitor" },
      user: null,
      createdAt: at,
    },
    {
      id: ID.c,
      type: "status_change",
      body: null,
      data: { from: "new", to: "contacted", lostReason: null },
      user,
      createdAt: at,
    },
  ],
  visits: [
    {
      id: ID.d,
      leadId: ID.a,
      contact: { id: ID.c, name: "Laura Gómez" },
      listing: null,
      agent: user,
      status: "scheduled",
      scheduledAt: at,
      createdAt: at,
    },
  ],
};

describe("DTOs del panel (P4, P5)", () => {
  it("LeadListItemDto acepta una fila de la bandeja y una carga manual sin atribución ni publicación", () => {
    expect(LeadListItemDtoSchema.safeParse(listItem).success).toBe(true);
    const manual = {
      ...listItem,
      source: "manual_whatsapp",
      channel: null,
      platform: null,
      listing: null,
      assignedUser: null,
    };
    expect(LeadListItemDtoSchema.safeParse(manual).success).toBe(true);
  });

  it("LeadListItemDto rechaza estado, origen, canal o fecha inválidos", () => {
    for (const patch of [
      { status: "anonymized" },
      { source: "telegram" },
      { channel: "tv" },
      { createdAt: "ayer" },
      { lostReason: "aburrimiento" },
      { id: "no-uuid" },
    ]) {
      expect(
        LeadListItemDtoSchema.safeParse({ ...listItem, ...patch }).success,
        JSON.stringify(patch),
      ).toBe(false);
    }
  });

  it("la lista paginada lleva items, page, pageSize, total y totalPages", () => {
    const page = { items: [listItem], page: 1, pageSize: 20, total: 1, totalPages: 1 };
    expect(LeadListDtoSchema.safeParse(page).success).toBe(true);
    expect(
      LeadListDtoSchema.safeParse({ ...page, items: [{ ...listItem, status: "x" }] }).success,
    ).toBe(false);
  });

  it("LeadDetailDto acepta el detalle completo con su línea de tiempo y visitas", () => {
    const r = LeadDetailDtoSchema.safeParse(detail);
    expect(r.success).toBe(true);
  });

  it("LeadDetailDto rechaza un teléfono que no es E.164 y una actividad con `data` de otro tipo", () => {
    const badPhone = { ...detail, contact: { ...detail.contact, phone: "343 412 3456" } };
    expect(LeadDetailDtoSchema.safeParse(badPhone).success).toBe(false);
    const badActivity = {
      ...detail,
      activities: [
        {
          id: ID.a,
          type: "status_change",
          body: null,
          data: { template: "lead_new" },
          user: null,
          createdAt: at,
        },
      ],
    };
    expect(LeadDetailDtoSchema.safeParse(badActivity).success).toBe(false);
  });

  it("las actividades `note` y `call` no llevan `data`", () => {
    const note = { id: ID.a, type: "note", body: "Llamar mañana", data: null, user, createdAt: at };
    expect(LeadActivityDtoSchema.safeParse(note).success).toBe(true);
    expect(LeadActivityDtoSchema.safeParse({ ...note, data: { x: 1 } }).success).toBe(false);
    expect(LeadActivityDtoSchema.safeParse({ ...note, type: "sms" }).success).toBe(false);
  });

  it("ContactDto, ConsentDto y VisitDto validan sus campos", () => {
    expect(ContactDtoSchema.safeParse(detail.contact).success).toBe(true);
    expect(ContactDtoSchema.safeParse({ ...detail.contact, id: "x" }).success).toBe(false);
    expect(ConsentDtoSchema.safeParse({ textVersion: 3, acceptedAt: at }).success).toBe(true);
    expect(ConsentDtoSchema.safeParse({ textVersion: 0, acceptedAt: at }).success).toBe(false);
    expect(VisitDtoSchema.safeParse(detail.visits[0]).success).toBe(true);
    expect(VisitDtoSchema.safeParse({ ...detail.visits[0], status: "pending" }).success).toBe(
      false,
    );
  });

  it("Zod descarta lo no declarado: `tenantId` y `visitorDayHash` no salen en ningún DTO del panel", () => {
    const out = LeadDetailDtoSchema.parse({ ...detail, tenantId: ID.a, visitorDayHash: "abc123" });
    expect(out).not.toHaveProperty("tenantId");
    expect(out).not.toHaveProperty("visitorDayHash");
  });
});

/** DTOs del panel: pueden llevar datos personales del contacto, pero ningún secreto ni dato interno. */
const PANEL_FORBIDDEN = [
  "tenantId",
  "visitorDayHash",
  "passwordHash",
  "totpSecretEnc",
  "tokenHash",
  "refreshToken",
  "accessToken",
  "password",
  "emailNorm",
  "phoneE164",
  "turnstileToken",
  "website",
  "createdByTenantId",
];

describe("DTOs del panel no exponen campos internos ni secretos", () => {
  it.each([
    ["LeadListItemDto", LeadListItemDtoSchema],
    ["LeadListDto", LeadListDtoSchema],
    ["LeadDetailDto", LeadDetailDtoSchema],
    ["LeadActivityDto", LeadActivityDtoSchema],
    ["VisitDto", VisitDtoSchema],
  ] as const)("%s", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    for (const forbidden of PANEL_FORBIDDEN) expect(keys).not.toContain(forbidden);
  });

  it("la fila de la bandeja no lleva email ni teléfono: solo el nombre del contacto", () => {
    const keys = collectKeys(LeadListItemDtoSchema);
    expect(keys).not.toContain("email");
    expect(keys).not.toContain("phone");
    expect(keys).not.toContain("body");
  });

  it("la actividad no declara claves de datos personales dentro de `data`", () => {
    const dataKeys = LeadActivityDtoSchema.options.flatMap((o) => {
      const data = (o.shape as { data: z.ZodType }).data;
      return collectKeys(data);
    });
    for (const key of dataKeys)
      expect(key).not.toMatch(/mail|phone|name|body|message|address|ip$/i);
  });
});

describe("el formulario público y su respuesta no filtran datos del panel", () => {
  it("la respuesta solo declara `received`", () => {
    expect(collectKeys(PublicLeadResponseDataSchema)).toEqual(["received"]);
  });

  it("el formulario no declara campos internos del lead (estado, asignación, hash del visitante, tenant)", () => {
    const keys = collectKeys(PublicLeadRequestSchema);
    for (const k of [
      "tenantId",
      "status",
      "assignedUserId",
      "visitorDayHash",
      "firstResponseAt",
      "lostReason",
      "seenAt",
    ]) {
      expect(keys).not.toContain(k);
    }
  });
});

/** Reglas del outbox de la API (`apps/api/src/shared/outbox/payload.ts`), copiadas para verificar el contrato. */
const PII_KEY =
  /(mail|phone|telefono|celular|mobile|name|nombre|apellido|body|message|mensaje|address|direccion|dni|cuit|cuil|password|clave|token|secret|content|text|subject|asunto|comment)/i;
const ID_KEY = /^[a-z][A-Za-z0-9]*Id$/;
const LABEL_KEYS = new Set(["template", "event", "kind"]);
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/;

describe("payloads de emails por outbox (L03)", () => {
  const payload = { template: "lead_new", leadId: ID.a, activityId: ID.b } as const;

  it("acepta los dos correos de L03: aviso a la inmobiliaria y confirmación al visitante", () => {
    expect(LeadEmailPayloadSchema.safeParse(payload).success).toBe(true);
    expect(
      LeadEmailPayloadSchema.safeParse({ ...payload, template: "lead_visitor_confirmation" })
        .success,
    ).toBe(true);
  });

  it("rechaza plantillas desconocidas, ids que no son UUID y campos que faltan", () => {
    expect(LeadEmailPayloadSchema.safeParse({ ...payload, template: "lead_spam" }).success).toBe(
      false,
    );
    expect(LeadEmailPayloadSchema.safeParse({ ...payload, leadId: "123" }).success).toBe(false);
    expect(LeadEmailPayloadSchema.safeParse({ template: "lead_new", leadId: ID.a }).success).toBe(
      false,
    );
  });

  it("PROHIBIDO: rechaza cualquier dato personal o tenant (nombre, email, teléfono, mensaje, tenantId)", () => {
    for (const extra of [
      { email: "laura@example.com" },
      { to: "laura@example.com" },
      { phone: "+5493434123456" },
      { name: "Laura" },
      { message: "Hola" },
      { tenantId: ID.c },
    ]) {
      expect(
        LeadEmailPayloadSchema.safeParse({ ...payload, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });

  it("todas sus claves cumplen la lista blanca del outbox: etiqueta, <algo>Id, sin pinta de PII ni de tenant", () => {
    const keys = collectKeys(LeadEmailPayloadSchema);
    expect(keys.sort()).toEqual(["activityId", "leadId", "template"]);
    for (const key of keys) {
      expect(LABEL_KEYS.has(key) || ID_KEY.test(key), key).toBe(true);
      expect(PII_KEY.test(key), key).toBe(false);
      expect(/tenant/i.test(key), key).toBe(false);
    }
  });

  it("la clave de idempotencia es válida, distinta por correo y por consulta, y estable", () => {
    const notify = leadEmailIdempotencyKey(payload);
    const confirm = leadEmailIdempotencyKey({ ...payload, template: "lead_visitor_confirmation" });
    const second = leadEmailIdempotencyKey({ ...payload, activityId: ID.c });
    expect(notify).toBe(`lead:${ID.a}:inquiry:${ID.b}:notify-tenant`);
    expect(confirm).toBe(`lead:${ID.a}:inquiry:${ID.b}:confirm-visitor`);
    expect(new Set([notify, confirm, second]).size).toBe(3);
    for (const key of [notify, confirm, second]) expect(IDEMPOTENCY_KEY.test(key), key).toBe(true);
    expect(leadEmailIdempotencyKey(payload)).toBe(notify);
  });
});
