import { z } from "zod";

/** Países del MVP-A (D9, ampliación 2026-11-12): Argentina (Georef) y sur de Brasil (IBGE). ISO 3166-1 alfa-2. */
export const COUNTRY_CODES = ["AR", "BR"] as const;
export const CountryCodeSchema = z.enum(COUNTRY_CODES, "El país no es válido");
export type CountryCode = z.infer<typeof CountryCodeSchema>;

export const COUNTRY_CODE = { AR: "AR", BR: "BR" } as const satisfies Record<
  CountryCode,
  CountryCode
>;
