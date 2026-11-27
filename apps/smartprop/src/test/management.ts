import type {
  ManagedPropertyDto,
  PersonDto,
  PersonSummaryDto,
  PropertyOwnersDto,
} from "@smartprop/shared";

/** Fabricas de DTOs de la gestion para las pruebas (datos ficticios: emails @example.com, documentos inventados). */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const NOW = "2026-11-13T13:42:00.000Z";

export function summary(n: number, over: Partial<PersonSummaryDto> = {}): PersonSummaryDto {
  return {
    id: uuid(n),
    kind: "natural",
    name: `Persona ${n}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumberMasked: "••••5678",
    cbuMasked: "••••1234",
    archivedAt: null,
    anonymizedAt: null,
    ...over,
  };
}

export function person(n: number, over: Partial<PersonDto> = {}): PersonDto {
  return {
    id: uuid(n),
    kind: "natural",
    name: `Persona ${n}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: "12345678",
    email: `persona${n}@example.com`,
    phone: "+5493434123456",
    address: "Calle Falsa 123",
    cbu: "0170099220000067797370",
    cbuAlias: "mi.alias.cuenta",
    contactId: null,
    archivedAt: null,
    anonymizedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

/** La vista de un agente: la API no manda el CBU ni el alias (ausentes, no `null`). */
export function personForAgent(n: number, over: Partial<PersonDto> = {}): PersonDto {
  const { cbu: _cbu, cbuAlias: _alias, ...rest } = person(n, over);
  return rest;
}

export function ownersDto(
  shares: readonly [number, number][],
  propertyId = uuid(60),
): PropertyOwnersDto {
  return {
    propertyId,
    owners: shares.map(([n, shareBp]) => ({
      person: { id: uuid(n), name: `Persona ${n}` },
      shareBp,
    })),
    totalBp: shares.reduce((acc, [, bp]) => acc + bp, 0),
  };
}

export function managed(n: number, over: Partial<ManagedPropertyDto> = {}): ManagedPropertyDto {
  return {
    propertyId: uuid(60 + n),
    propertyType: { id: uuid(80), name: "Departamento", slug: "departamento" } as never,
    address: `Calle ${n} 100`,
    locality: { id: uuid(81), name: "Paraná" },
    owners: [
      { person: { id: uuid(1), name: "Persona 1" }, shareBp: 5000 },
      { person: { id: uuid(2), name: "Persona 2" }, shareBp: 5000 },
    ],
    totalBp: 10000,
    activeContract: null,
    ...over,
  };
}

export function page<T>(items: T[], total = items.length) {
  return {
    ok: true as const,
    data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
  };
}
