import type { LeadDetailDto, LeadListItemDto, VisitDto } from "@smartprop/shared";

/** Fabricas de DTOs de leads para las pruebas (datos ficticios: emails @example.com, telefonos inventados). */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const NOW = "2026-11-13T13:42:00.000Z";

export function listItem(n: number, over: Partial<LeadListItemDto> = {}): LeadListItemDto {
  return {
    id: uuid(n),
    contact: { id: uuid(n + 40), name: `Contacto ${n}` },
    listing: { id: uuid(n + 70), title: `Casa ${n}` },
    source: "form",
    channel: "organic_search",
    platform: "google",
    campaign: null,
    assignedUser: { id: uuid(90), name: "Mateo" },
    status: "new",
    lostReason: null,
    seenAt: null,
    firstResponseAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

export function visit(n: number, over: Partial<VisitDto> = {}): VisitDto {
  return {
    id: uuid(n + 20),
    leadId: uuid(1),
    contact: { id: uuid(41), name: "Contacto 1" },
    listing: { id: uuid(71), title: "Casa 1" },
    agent: { id: uuid(90), name: "Mateo" },
    status: "scheduled",
    scheduledAt: "2026-11-20T13:30:00.000Z",
    createdAt: NOW,
    ...over,
  };
}

export function detail(over: Partial<LeadDetailDto> = {}): LeadDetailDto {
  const base = listItem(1);
  return {
    ...base,
    contact: {
      id: base.contact.id,
      name: base.contact.name,
      email: "laura@example.com",
      phone: "+5493434123456",
      anonymizedAt: null,
    },
    landingPageType: "property_detail",
    locale: "es",
    consent: { textVersion: 2, acceptedAt: NOW },
    activities: [
      {
        id: uuid(60),
        type: "inquiry",
        body: "Hola, ¿acepta permuta?",
        user: null,
        data: { source: "form" },
        createdAt: NOW,
      },
    ],
    visits: [],
    ...over,
  };
}
