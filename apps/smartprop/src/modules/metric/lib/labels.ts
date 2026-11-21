import { CHANNEL_LABELS, PLATFORM_LABELS } from "@/modules/lead/messages";
import { DEVICE_LABELS, MESSAGES } from "../messages";
import { countryName } from "./format";

/** Valor con que la API marca "las demas campanas" (la regex de campana no admite parentesis: no choca con una real). */
export const OTHER_CAMPAIGNS = "(otros)";

function lookup(map: Readonly<Record<string, string>>, value: string): string {
  // `hasOwn`: un valor como "constructor" o "__proto__" no puede salir de la cadena de prototipos.
  return Object.hasOwn(map, value) ? (map[value] as string) : value;
}

/**
 * Texto de un valor de dimension del resumen. `null` es "sin dato". Los valores que no conocemos (una plataforma
 * nueva, una campana inventada por quien arma el link) se muestran TAL CUAL como texto: el que renderiza los escapa,
 * nunca se interpretan como HTML.
 */
export function dimensionLabel(dimension: string, value: string | null | undefined): string {
  if (value === null || value === undefined) return MESSAGES.shared.noData;
  switch (dimension) {
    case "channel":
      return lookup(CHANNEL_LABELS, value);
    case "platform":
      return lookup(PLATFORM_LABELS, value);
    case "device":
      return lookup(DEVICE_LABELS, value);
    case "country":
      return countryName(value);
    case "campaign":
      return value === OTHER_CAMPAIGNS ? MESSAGES.shared.others : value;
    default:
      return value;
  }
}

/** `true` si el valor no existe (`null` o ausente): en el celular esa celda se omite de la tarjeta. */
export function isMissing(value: unknown): boolean {
  return value === null || value === undefined;
}
