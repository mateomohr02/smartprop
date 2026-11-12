import { z } from "zod";
import { CountryCodeSchema } from "../enums/country-code.enum.js";
import { CatalogSlugSchema } from "./catalog-name.schema.js";

/**
 * Ubicaciones globales (D9) tal como salen de la API. Listas blancas: ningún DTO declara
 * `createdByTenantId`, `aliasOfId` ni datos del seed; Zod descarta lo no declarado.
 * Provincia = estado (UF) en Brasil, departamento = microrregión, localidad = município.
 */

/** Padre mínimo para desambiguar. */
export const LocationRefSchema = z.object({
  id: z.uuid("El identificador no es válido"),
  name: z.string(),
});
export type LocationRef = z.infer<typeof LocationRefSchema>;

export const CountryDtoSchema = z.object({
  id: z.uuid(),
  code: CountryCodeSchema,
  name: z.string(),
});
export type CountryDto = z.infer<typeof CountryDtoSchema>;

export const ProvinceDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: CatalogSlugSchema,
  country: LocationRefSchema,
});
export type ProvinceDto = z.infer<typeof ProvinceDtoSchema>;

export const DepartmentDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: CatalogSlugSchema,
  province: LocationRefSchema,
});
export type DepartmentDto = z.infer<typeof DepartmentDtoSchema>;

export const LocalityDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: CatalogSlugSchema,
  department: LocationRefSchema,
});
export type LocalityDto = z.infer<typeof LocalityDtoSchema>;
