import type { UnmetDemandItem } from "@smartprop/shared";
import { OPERATION_LABELS } from "@/modules/property/messages";
import { minorToInput } from "@/modules/property/lib/money";
import { BEDROOMS_LABELS, MESSAGES } from "../messages";

/**
 * Partes legibles de una combinacion buscada sin resultados. Los nombres (tipo, zona) vienen de los catalogos de la
 * API y se muestran como texto: React los escapa, nunca se arman como HTML.
 */
export interface UnmetParts {
  operation: string;
  type: string;
  zone: string;
  bedrooms: string;
  price: string;
}

export function unmetParts(item: UnmetDemandItem): UnmetParts {
  const t = MESSAGES.report;
  return {
    operation: item.operation ? OPERATION_LABELS[item.operation] : t.unmetAnyOperation,
    type: item.propertyType?.name ?? t.unmetAnyType,
    zone: item.location?.name ?? t.unmetAnyZone,
    bedrooms: BEDROOMS_LABELS[item.bedrooms],
    price: item.price
      ? t.priceRange(
          item.price.currency,
          minorToInput(item.price.min),
          item.price.max === null ? null : minorToInput(item.price.max),
        )
      : t.unmetAnyPrice,
  };
}

/** `Alquiler · Depto · Centro` para la lista corta de P1 (solo lo que la busqueda fijo, mas los dormitorios si los fijo). */
export function unmetSummary(item: UnmetDemandItem): string {
  const parts = unmetParts(item);
  const pieces = [
    item.operation ? parts.operation : null,
    item.propertyType ? parts.type : null,
    item.bedrooms === "any" ? null : parts.bedrooms,
    item.location ? parts.zone : null,
  ].filter((piece): piece is string => piece !== null);
  return pieces.length > 0 ? pieces.join(" · ") : MESSAGES.report.unmetAnyZone;
}
