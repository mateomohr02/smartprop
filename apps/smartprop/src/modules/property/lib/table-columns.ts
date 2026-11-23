import {
  LISTING_OPERATIONS,
  LISTING_STATUSES,
  PRICE_CURRENCIES,
  type ListingListItemDto,
} from "@smartprop/shared";
import type { ColumnOption, ColumnSpec } from "@/components/ui/table-controls";
import { MESSAGES, OPERATION_LABELS, STATUS_LABELS } from "../messages";

/** Columnas de P2 que se muestran como encabezado (el resto del orden y filtro sale de la barra de la tabla). */
export const LISTING_HEADER_COLUMNS = [
  "title",
  "operation",
  "price",
  "status",
  "visits30d",
  "leadCount",
] as const;

/** Columnas que no tienen encabezado en la tabla: su menú vive siempre en la barra. */
export const LISTING_EXTRA_COLUMNS = [
  "isFeatured",
  "agent",
  "locality",
  "daysOnMarket",
  "publishedAt",
  "createdAt",
  "updatedAt",
] as const;

/**
 * Opciones de los filtros por id de P2 (agente y localidad): las de los compañeros de la inmobiliaria
 * (`/users/lookup`) y las localidades de las publicaciones ya cargadas en la pantalla.
 */
export function listingColumns(source: {
  agents: readonly { id: string; name: string }[];
  items: readonly Pick<ListingListItemDto, "locality">[];
}): ColumnSpec[] {
  const c = MESSAGES.list.columns;
  const localities = new Map<string, string>();
  for (const item of source.items) {
    if (item.locality) localities.set(item.locality.id, item.locality.name);
  }
  const localityOptions: ColumnOption[] = [...localities]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
  return [
    { name: "title", label: c.property },
    {
      name: "operation",
      label: c.operation,
      options: LISTING_OPERATIONS.map((value) => ({ value, label: OPERATION_LABELS[value] })),
    },
    {
      name: "price",
      label: c.price,
      money: true,
      companion: {
        name: "currency",
        label: c.currency,
        options: PRICE_CURRENCIES.map((value) => ({ value, label: value })),
      },
    },
    {
      name: "status",
      label: c.status,
      options: LISTING_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
    },
    { name: "visits30d", label: c.views30d },
    { name: "leadCount", label: c.leads },
    { name: "isFeatured", label: c.featured },
    {
      name: "agent",
      label: c.agent,
      options: source.agents.map((a) => ({ value: a.id, label: a.name })),
    },
    { name: "locality", label: c.locality, options: localityOptions },
    { name: "daysOnMarket", label: c.daysOnMarket },
    { name: "publishedAt", label: c.publishedAt },
    { name: "createdAt", label: c.createdAt },
    { name: "updatedAt", label: c.updatedAt },
  ];
}
