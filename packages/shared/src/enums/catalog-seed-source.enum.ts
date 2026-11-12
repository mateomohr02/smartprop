import { z } from "zod";
import type { CountryCode } from "./country-code.enum.js";

/** Fuente oficial del seed de ubicaciones (D9): API Georef (Argentina) o API de Localidades del IBGE (Brasil). */
export const CATALOG_SEED_SOURCES = ["georef", "ibge"] as const;
export const CatalogSeedSourceSchema = z.enum(
  CATALOG_SEED_SOURCES,
  "La fuente del seed no es válida",
);
export type CatalogSeedSource = z.infer<typeof CatalogSeedSourceSchema>;

/** Fuente de cada país. */
export const SEED_SOURCE_BY_COUNTRY = {
  AR: "georef",
  BR: "ibge",
} as const satisfies Record<CountryCode, CatalogSeedSource>;
