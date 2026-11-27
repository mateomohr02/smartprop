import {
  maskCbu,
  maskSensitiveNumber,
  type ManagedPropertyDto,
  type OwnerShareDto,
  type PersonDto,
  type PersonSummaryDto,
  type PropertyOwnersDto,
  type UserRole,
} from "@smartprop/shared";
import type {
  ActiveContractRow,
  ManagedPropertyRow,
  OwnerRow,
  PersonRow,
} from "../../db/repositories/management/people.repository.js";

/**
 * Filas -> DTOs de `packages/shared`. Lista blanca: ningun DTO lleva `tenantId`, `nameNorm` ni `emailNorm` (el email sale como
 * `email`). SEC-38: el CBU y el alias solo los ven `owner` y `admin`; para un `agent` los campos NO viajan (ausentes, no `null`), y
 * el documento sale enmascarado tambien en el detalle (arquitectura «Permisos por rol»: el agente ve personas sin CBU ni
 * documentos de identidad).
 */

/** `true` si el rol puede ver el CBU, el alias y el documento completos. */
export const canSeeSensitive = (role: UserRole): boolean => role === "owner" || role === "admin";

const iso = (value: Date): string => value.toISOString();
const isoOrNull = (value: Date | null): string | null => (value === null ? null : iso(value));

export function toPersonSummaryDto(row: PersonRow, role: UserRole): PersonSummaryDto {
  const dto: PersonSummaryDto = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    roles: row.roles,
    documentType: row.documentType,
    documentNumberMasked:
      row.documentNumber === null ? null : maskSensitiveNumber(row.documentNumber),
    archivedAt: isoOrNull(row.archivedAt),
    anonymizedAt: isoOrNull(row.anonymizedAt),
  };
  if (canSeeSensitive(role)) dto.cbuMasked = row.cbu === null ? null : maskCbu(row.cbu);
  return dto;
}

export function toPersonDto(row: PersonRow, role: UserRole): PersonDto {
  const sensitive = canSeeSensitive(role);
  const dto: PersonDto = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    roles: row.roles,
    documentType: row.documentType,
    documentNumber:
      row.documentNumber === null || sensitive
        ? row.documentNumber
        : maskSensitiveNumber(row.documentNumber),
    email: row.emailNorm,
    phone: row.phoneE164,
    address: row.address,
    contactId: row.contactId,
    archivedAt: isoOrNull(row.archivedAt),
    anonymizedAt: isoOrNull(row.anonymizedAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
  if (sensitive) {
    dto.cbu = row.cbu;
    dto.cbuAlias = row.cbuAlias;
  }
  return dto;
}

const toOwnerShareDto = (row: OwnerRow): OwnerShareDto => ({
  person: { id: row.personId, name: row.name },
  shareBp: row.shareBp,
});

const totalOf = (rows: readonly OwnerRow[]): number =>
  rows.reduce((acc, row) => acc + row.shareBp, 0);

export function toPropertyOwnersDto(
  propertyId: string,
  rows: readonly OwnerRow[],
): PropertyOwnersDto {
  return { propertyId, owners: rows.map(toOwnerShareDto), totalBp: totalOf(rows) };
}

export function toManagedPropertyDto(
  row: ManagedPropertyRow,
  owners: readonly OwnerRow[],
  contract: ActiveContractRow | undefined,
): ManagedPropertyDto {
  return {
    propertyId: row.propertyId,
    propertyType: {
      id: row.propertyTypeId,
      name: row.propertyTypeName,
      slug: row.propertyTypeSlug,
    },
    address: row.address,
    locality:
      row.localityId === null || row.localityName === null
        ? null
        : { id: row.localityId, name: row.localityName },
    owners: owners.map(toOwnerShareDto),
    totalBp: totalOf(owners),
    activeContract: contract
      ? {
          id: contract.id,
          number: contract.number,
          lessee: { id: contract.lesseeId, name: contract.lesseeName },
          endDate: contract.endDate,
        }
      : null,
  };
}
