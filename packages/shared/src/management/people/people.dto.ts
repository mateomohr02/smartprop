import { z } from "zod";
import { PropertyTypeDtoSchema } from "../../catalog/catalog-item.dto.js";
import { LocationRefSchema } from "../../catalog/location.dto.js";
import { PhoneE164Schema } from "../../common/phone.schema.js";
import {
  PersonDocumentTypeSchema,
  PersonKindSchema,
  PersonRoleSchema,
} from "../../enums/management/person.enums.js";
import { LocalDaySchema } from "../common/local-day.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { ApiFailSchema } from "../../http/api-response.schema.js";
import { BASIS_POINTS_TOTAL, ShareBpSchema } from "../money/split.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** Nombre que muestra el panel de una persona anonimizada (modelo-datos §8.7). */
export const ANONYMIZED_PERSON_NAME = "Persona anonimizada";

/**
 * DTOs de personas para el panel (D47). Lista blanca de campos: sin `tenantId`, `nameNorm` ni `emailNorm`.
 *
 * **Datos sensibles (SEC-38).**
 * - El CBU y el alias solo los lee `owner` y `admin`. Para un `agent` los campos **no viajan** (ausentes, no
 *   `null`: `null` significaría «no cargado»). En la lista `PersonSummaryDto` el CBU va **enmascarado**
 *   (`cbuMasked`, `••••1234`); el valor completo solo está en el detalle `PersonDto`.
 * - El documento va **enmascarado en la lista** (`documentNumberMasked`) y completo solo en el detalle. El diseño
 *   solo exige el enmascarado del CBU; el del documento es la elección conservadora de este contrato (ampliar
 *   después es *expand*, achicar sería un cambio incompatible).
 */

/** Fila de la lista de personas (`GET /people`). */
export const PersonSummaryDtoSchema = z.object({
  id: z.uuid(),
  kind: PersonKindSchema,
  name: z.string(),
  roles: z.array(PersonRoleSchema),
  documentType: PersonDocumentTypeSchema.nullable(),
  /** `••••5678`; `null` si no tiene documento. */
  documentNumberMasked: z.string().nullable(),
  /** `••••1234`. Ausente para un `agent`; `null` si el CBU no está cargado. */
  cbuMasked: z.string().nullable().optional(),
  archivedAt: UtcInstantSchema.nullable(),
  anonymizedAt: UtcInstantSchema.nullable(),
});
export type PersonSummaryDto = z.infer<typeof PersonSummaryDtoSchema>;

export const PersonListDtoSchema = paginatedSchema(PersonSummaryDtoSchema);
export type PersonListDto = z.infer<typeof PersonListDtoSchema>;

/** Detalle de una persona (`GET`/`POST`/`PUT /people/...`). */
export const PersonDtoSchema = z.object({
  id: z.uuid(),
  kind: PersonKindSchema,
  name: z.string(),
  roles: z.array(PersonRoleSchema),
  documentType: PersonDocumentTypeSchema.nullable(),
  /** Normalizado (solo dígitos en DNI, CUIT y CUIL). */
  documentNumber: z.string().nullable(),
  email: z.string().nullable(),
  phone: PhoneE164Schema.nullable(),
  address: z.string().nullable(),
  /** CBU completo de 22 dígitos. Ausente para un `agent`; `null` si no está cargado. */
  cbu: z.string().nullable().optional(),
  /** Alias del CBU. Ausente para un `agent`. */
  cbuAlias: z.string().nullable().optional(),
  /** Contacto de origen si nació de «convertir contacto»; solo informativo. */
  contactId: z.uuid().nullable(),
  archivedAt: UtcInstantSchema.nullable(),
  anonymizedAt: UtcInstantSchema.nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
});
export type PersonDto = z.infer<typeof PersonDtoSchema>;

/** Una persona dentro de otro objeto (titular de un inmueble, parte de un contrato): solo su id y su nombre. */
export const PersonRefDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
export type PersonRefDto = z.infer<typeof PersonRefDtoSchema>;

/** Un titular de un inmueble con su porcentaje en basis points. */
export const OwnerShareDtoSchema = z.object({
  person: PersonRefDtoSchema,
  shareBp: ShareBpSchema,
});
export type OwnerShareDto = z.infer<typeof OwnerShareDtoSchema>;

/**
 * `GET`/`PUT /properties/:propertyId/owners`. Un inmueble sin titulares cargados es válido (`owners` vacío y
 * `totalBp` 0), pero no se puede activar un contrato sobre él. `totalBp` es 0 o `BASIS_POINTS_TOTAL`.
 */
export const PropertyOwnersDtoSchema = z.object({
  propertyId: z.uuid(),
  owners: z.array(OwnerShareDtoSchema),
  totalBp: z.number().int().min(0).max(BASIS_POINTS_TOTAL),
});
export type PropertyOwnersDto = z.infer<typeof PropertyOwnersDtoSchema>;

/** Contrato vigente de un inmueble administrado, resumido. */
export const ManagedPropertyContractDtoSchema = z.object({
  id: z.uuid(),
  number: z.number().int().min(1),
  lessee: PersonRefDtoSchema,
  endDate: LocalDaySchema,
});
export type ManagedPropertyContractDto = z.infer<typeof ManagedPropertyContractDtoSchema>;

/** Fila de `GET /properties/managed`: inmueble, titulares y contrato vigente (si hay). */
export const ManagedPropertyDtoSchema = z.object({
  propertyId: z.uuid(),
  propertyType: PropertyTypeDtoSchema,
  address: z.string(),
  locality: LocationRefSchema.nullable(),
  owners: z.array(OwnerShareDtoSchema),
  totalBp: z.number().int().min(0).max(BASIS_POINTS_TOTAL),
  activeContract: ManagedPropertyContractDtoSchema.nullable(),
});
export type ManagedPropertyDto = z.infer<typeof ManagedPropertyDtoSchema>;

export const ManagedPropertyListDtoSchema = paginatedSchema(ManagedPropertyDtoSchema);
export type ManagedPropertyListDto = z.infer<typeof ManagedPropertyListDtoSchema>;

/**
 * 409 `PERSON_DUPLICATE`: ya existe una persona con ese documento. El sobre de error de la API no tiene un lugar
 * estándar para datos extra, por eso este contrato agrega `existingId` al nivel del sobre; el panel lo usa para
 * proponer la persona existente (L14-04).
 */
export const PersonDuplicateFailSchema = ApiFailSchema.extend({
  code: z.literal("PERSON_DUPLICATE"),
  existingId: z.uuid(),
});
export type PersonDuplicateFail = z.infer<typeof PersonDuplicateFailSchema>;
