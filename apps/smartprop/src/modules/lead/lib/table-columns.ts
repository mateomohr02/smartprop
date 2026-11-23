import {
  LEAD_LOST_REASONS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  TRAFFIC_CHANNELS,
  TRAFFIC_PLATFORMS,
  type ListingListItemDto,
  type UserLookupDto,
} from "@smartprop/shared";
import type { ColumnSpec } from "@/components/ui/table-controls";
import {
  CHANNEL_LABELS,
  LOST_REASON_LABELS,
  MESSAGES,
  PLATFORM_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
} from "../messages";

/** Columnas de P4 con encabezado en la tabla, en orden (la de contacto no se filtra: lleva datos personales). */
export const LEAD_HEADER_COLUMNS = [
  "listing",
  "source",
  "assignedUser",
  "status",
  "createdAt",
] as const;

/** Columnas sin encabezado en la tabla: su menú vive siempre en la barra. */
export const LEAD_EXTRA_COLUMNS = [
  "channel",
  "platform",
  "campaign",
  "lostReason",
  "updatedAt",
  "firstResponseAt",
] as const;

/** D40: columnas de la bandeja con orden y filtro; los filtros por id usan las opciones que ya carga la pantalla. */
export function leadColumns(source: {
  agents: readonly UserLookupDto[];
  listings: readonly Pick<ListingListItemDto, "id" | "title">[];
}): ColumnSpec[] {
  const c = MESSAGES.list.columns;
  const x = MESSAGES.list.extraColumns;
  return [
    {
      name: "listing",
      label: c.property,
      options: source.listings.map((l) => ({
        value: l.id,
        label: l.title ?? MESSAGES.list.untitledListing,
      })),
    },
    {
      name: "source",
      label: c.origin,
      options: LEAD_SOURCES.map((value) => ({ value, label: SOURCE_LABELS[value] })),
    },
    {
      name: "assignedUser",
      label: c.assigned,
      options: source.agents.map((a) => ({ value: a.id, label: a.name })),
    },
    {
      name: "status",
      label: c.status,
      options: LEAD_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })),
    },
    { name: "createdAt", label: c.received },
    {
      name: "channel",
      label: x.channel,
      options: TRAFFIC_CHANNELS.map((value) => ({ value, label: CHANNEL_LABELS[value] })),
    },
    {
      name: "platform",
      label: x.platform,
      options: TRAFFIC_PLATFORMS.map((value) => ({ value, label: PLATFORM_LABELS[value] })),
    },
    { name: "campaign", label: x.campaign },
    {
      name: "lostReason",
      label: x.lostReason,
      options: LEAD_LOST_REASONS.map((value) => ({ value, label: LOST_REASON_LABELS[value] })),
    },
    { name: "updatedAt", label: x.updatedAt },
    { name: "firstResponseAt", label: x.firstResponseAt },
  ];
}
