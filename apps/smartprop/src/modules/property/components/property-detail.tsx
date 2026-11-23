import type { ListingDetailDto, PropertyDto, PropertyMediaDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import type { MapConfig } from "@/config/map";
import { LazyPropertyMap } from "./lazy-property-map";
import { formatDateTime } from "@/modules/lead/lib/datetime";
import { formatMoney } from "../lib/money";
import {
  CONDITION_LABELS,
  LOCALE_LABELS,
  MESSAGES,
  OPERATION_LABELS,
  STATUS_LABELS,
} from "../messages";

const SECTION = "min-w-0 card p-4 md:p-5";

function Facts({ items }: { items: readonly { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
          <dd className="mt-0.5 break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const dash = <span aria-label={MESSAGES.detail.noData}>—</span>;

function m2(value: number | null) {
  return value === null ? dash : `${value} m²`;
}
function count(value: number | null) {
  return value === null ? dash : String(value);
}

/** Fotos del inmueble: la portada grande y el resto en una grilla. Las imagenes salen del CDN de Cloudinary. */
export function PropertyGallery({
  media,
  title,
}: {
  media: readonly PropertyMediaDto[];
  title: string;
}) {
  const t = MESSAGES.detail;
  const images = media
    .filter((item) => item.type === "image" || item.type === "floorplan")
    .toSorted((a, b) => a.position - b.position);
  if (images.length === 0) {
    return (
      <section aria-labelledby="ficha-fotos-title" className={SECTION}>
        <h2 id="ficha-fotos-title" className="text-base font-semibold md:text-lg">
          {t.photos}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{t.noPhotos}</p>
      </section>
    );
  }
  const cover = images.find((item) => item.isCover) ?? images[0];
  const rest = images.filter((item) => item !== cover);
  const alt = (item: PropertyMediaDto, index: number) =>
    item.altByLocale.es ?? (item.type === "floorplan" ? t.floorplan : `${title} (${index + 1})`);
  return (
    <section aria-labelledby="ficha-fotos-title" className={SECTION}>
      <h2 id="ficha-fotos-title" className="text-base font-semibold md:text-lg">
        {t.photos}{" "}
        <span className="text-sm font-normal text-muted-foreground">({images.length})</span>
      </h2>
      <div className="mt-3 space-y-2">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cover.url}
            alt={alt(cover, 0)}
            loading="eager"
            className="aspect-[16/9] max-h-[26rem] w-full rounded-lg object-cover"
          />
        ) : null}
        {rest.length > 0 ? (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {rest.map((item, index) => (
              <li key={item.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.thumbnailUrl}
                  alt={alt(item, index + 1)}
                  loading="lazy"
                  className="aspect-[4/3] w-full rounded-md object-cover"
                />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Ubicacion EXACTA del inmueble en un mapa (el panel es privado del tenant; el sitio publico muestra una aproximada).
 * Sin coordenadas, un aviso breve. `map` es la configuracion de teselas del servidor (`null` si no hay proveedor).
 */
export function PropertyLocation({
  property,
  map,
}: {
  property: PropertyDto;
  map: Pick<MapConfig, "tileUrl" | "attribution"> | null;
}) {
  const t = MESSAGES.detail;
  const place = [property.address, property.neighborhood?.name, property.locality?.name]
    .filter(Boolean)
    .join(", ");
  return (
    <section aria-labelledby="ficha-ubicacion-title" className={SECTION}>
      <h2 id="ficha-ubicacion-title" className="text-base font-semibold md:text-lg">
        {t.location}
      </h2>
      {place ? <p className="mt-1 text-sm break-words">{place}</p> : null}
      {property.geo === null ? (
        <p className="mt-2 text-sm text-muted-foreground">{t.noGeo}</p>
      ) : map === null ? (
        <p className="mt-2 text-sm text-muted-foreground">{t.mapUnavailable}</p>
      ) : (
        <>
          <div
            data-testid="property-map"
            className="mt-3 h-64 w-full overflow-hidden rounded-lg border border-border md:h-80"
          >
            <LazyPropertyMap
              lat={property.geo.lat}
              lng={property.geo.lng}
              tileUrl={map.tileUrl}
              attribution={map.attribution}
              label={t.mapLabel}
              zoomIn={t.mapZoomIn}
              zoomOut={t.mapZoomOut}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t.exactNote}</p>
        </>
      )}
    </section>
  );
}

/** Datos del inmueble (D34): tipo, ubicacion, superficies, ambientes, estado y comodidades. */
export function PropertyFacts({ property }: { property: PropertyDto }) {
  const t = MESSAGES.detail;
  const place = [property.neighborhood?.name, property.locality?.name].filter(Boolean).join(", ");
  return (
    <section aria-labelledby="ficha-inmueble-title" className={SECTION}>
      <h2 id="ficha-inmueble-title" className="mb-3 text-base font-semibold md:text-lg">
        {t.property}
      </h2>
      <Facts
        items={[
          { label: t.type, value: property.propertyType.name },
          { label: t.address, value: property.address || dash },
          { label: t.place, value: place || dash },
          {
            label: t.exactLocation,
            value: property.showExactLocation ? t.exactYes : t.exactNo,
          },
          { label: t.covered, value: m2(property.coveredM2) },
          { label: t.total, value: m2(property.totalM2) },
          { label: t.rooms, value: count(property.rooms) },
          { label: t.bedrooms, value: count(property.bedrooms) },
          { label: t.bathrooms, value: count(property.bathrooms) },
          {
            label: t.age,
            value: property.ageYears === null ? dash : t.years(property.ageYears),
          },
          {
            label: t.condition,
            value: property.condition ? CONDITION_LABELS[property.condition] : dash,
          },
        ]}
      />
      {property.roomDetails.length > 0 ? (
        <div className="mt-4 space-y-1">
          <h3 className="text-sm font-semibold">{t.roomDetails}</h3>
          <ul className="flex flex-wrap gap-2 text-sm">
            {property.roomDetails.map((room) => (
              <li key={room.roomType.id} className="chip">
                {room.quantity} × {room.roomType.name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-4 space-y-1">
        <h3 className="text-sm font-semibold">{t.amenities}</h3>
        {property.amenities.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noAmenities}</p>
        ) : (
          <ul className="flex flex-wrap gap-2 text-sm">
            {property.amenities.map((amenity) => (
              <li key={amenity.id} className="chip">
                {amenity.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Datos de la publicacion elegida: operacion, precio, expensas, financiacion, agente, textos e historial. */
export function ListingFacts({
  listing,
  timeZone,
}: {
  listing: ListingDetailDto;
  timeZone: string;
}) {
  const t = MESSAGES.detail;
  const es = listing.translations.find((item) => item.locale === "es");
  const others = listing.translations.filter((item) => item.locale !== "es");
  return (
    <section aria-labelledby="ficha-publicacion-title" className={SECTION}>
      <h2 id="ficha-publicacion-title" className="mb-3 text-base font-semibold md:text-lg">
        {t.listing}
      </h2>
      <Facts
        items={[
          { label: t.operation, value: OPERATION_LABELS[listing.operation] },
          {
            label: t.price,
            value: (
              <>
                {formatMoney(listing.priceAmount, listing.priceCurrency, true)}
                {!listing.priceVisible ? (
                  <span className="ml-1 text-xs text-muted-foreground">{t.priceHidden}</span>
                ) : null}
              </>
            ),
          },
          {
            label: t.expenses,
            value:
              listing.expensesAmountArs === null
                ? dash
                : formatMoney(listing.expensesAmountArs, "ARS", true),
          },
          {
            label: t.financing,
            value: listing.financingAvailable ? (
              <>
                <Badge tone="ok">{t.financingYes}</Badge>
                {listing.financingDetail ? (
                  <span className="mt-1 block whitespace-pre-line">{listing.financingDetail}</span>
                ) : null}
              </>
            ) : (
              t.financingNo
            ),
          },
          { label: t.featured, value: listing.isFeatured ? t.yes : t.no },
          { label: t.agent, value: listing.agent?.name ?? t.unassigned },
          {
            label: t.publishedAt,
            value: listing.publishedAt ? formatDateTime(listing.publishedAt, timeZone) : dash,
          },
          {
            label: t.daysOnMarket,
            value:
              listing.daysOnMarket === null
                ? dash
                : MESSAGES.list.daysOnMarket(listing.daysOnMarket),
          },
        ]}
      />
      <div className="mt-4 space-y-1">
        <h3 className="text-sm font-semibold">{es?.title ?? MESSAGES.list.untitled}</h3>
        <p className="text-sm whitespace-pre-line text-muted-foreground">
          {es?.description || t.noDescription}
        </p>
      </div>
      {others.length > 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {t.translations}:{" "}
          {others
            .map(
              (item) =>
                `${LOCALE_LABELS[item.locale]} (${item.status === "approved" ? t.approved : t.draft})`,
            )
            .join(", ")}
        </p>
      ) : null}
      {listing.history.length > 0 ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer rounded-sm text-primary underline-offset-2 hover:underline">
            {t.history}
          </summary>
          <ol className="mt-2 space-y-1">
            {listing.history.map((entry) => (
              <li key={entry.id} className="text-muted-foreground">
                {formatDateTime(entry.at, timeZone)} ·{" "}
                {entry.from ? `${STATUS_LABELS[entry.from]} → ` : ""}
                {STATUS_LABELS[entry.to]}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}
