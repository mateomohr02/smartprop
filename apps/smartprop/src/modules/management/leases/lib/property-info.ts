import {
  BASIS_POINTS_TOTAL,
  type LeaseContractDetailDto,
  type ManagedPropertyDto,
  type OwnerShareDto,
} from "@smartprop/shared";
import { formatBp } from "@/modules/management/shared/lib/money";

/** Inmueble elegido en el paso 1 con lo que el panel necesita para avisar antes de que la API rechace (L14-01 y L14-02). */
export interface PropertyInfo {
  id: string;
  address: string;
  owners: OwnerShareDto[];
  totalBp: number;
  /** Fin del contrato vigente del inmueble, si tiene uno. */
  activeUntil: string | null;
}

export type OwnersIssue = "none" | "shares" | null;

export function propertyInfoOf(property: ManagedPropertyDto): PropertyInfo {
  return {
    id: property.propertyId,
    address: property.address,
    owners: property.owners,
    totalBp: property.totalBp,
    activeUntil: property.activeContract?.endDate ?? null,
  };
}

/** Un borrador existente ya copio los propietarios del inmueble al crearse. */
export function propertyInfoOfLease(lease: LeaseContractDetailDto): PropertyInfo {
  return {
    id: lease.property.id,
    address: lease.property.address,
    owners: lease.owners,
    totalBp: lease.owners.reduce((sum, owner) => sum + owner.shareBp, 0),
    activeUntil: null,
  };
}

/** `none`: sin propietarios (422 `OWNERS_REQUIRED`); `shares`: no suman 100 % (422 `OWNER_SHARES_INVALID`). */
export function ownersIssue(info: PropertyInfo): OwnersIssue {
  if (info.owners.length === 0) return "none";
  if (info.totalBp !== BASIS_POINTS_TOTAL) return "shares";
  return null;
}

/** `Ana Perez 50 % · Luis Gomez 50 %`, para el detalle de una sugerencia. */
export function ownersSummary(owners: readonly OwnerShareDto[]): string {
  if (owners.length === 0) return "Sin propietarios cargados";
  return owners.map((owner) => `${owner.person.name} ${formatBp(owner.shareBp)}`).join(" · ");
}
