import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { detailPath } from "@/lib/routes/site-routes";
import { locationLabel } from "../lib/view";
import { ListingImage } from "./listing-image";
import { PriceLabel } from "./price-label";

export type CardHeading = "h2" | "h3";

/**
 * Tarjeta de propiedad (S1 "Destacadas" y S2). Un solo enlace (el titulo) cubre toda la tarjeta con un
 * pseudo-elemento: un lector de pantalla encuentra un enlace por propiedad, no tres. Nunca muestra la direccion
 * ni coordenadas (la API no las envia en la tarjeta).
 */
export function ListingCard({
  item,
  imageSrc,
  locale,
  defaultLocale,
  heading,
  preload = false,
}: {
  item: PublicListingCardDto;
  /** URL base de la portada (ya armada en el servidor), o `null`. */
  imageSrc: string | null;
  locale: Locale;
  defaultLocale: Locale;
  heading: CardHeading;
  preload?: boolean;
}) {
  const t = useTranslations("card");
  const Heading = heading;
  const facts: string[] = [];
  if (item.coveredM2) facts.push(t("coveredM2", { value: item.coveredM2 }));
  else if (item.totalM2) facts.push(t("totalM2", { value: item.totalM2 }));
  if (item.bedrooms) facts.push(t("bedrooms", { count: item.bedrooms }));
  if (item.rooms) facts.push(t("rooms", { count: item.rooms }));
  if (item.bathrooms) facts.push(t("bathrooms", { count: item.bathrooms }));
  const where = locationLabel(item.location);

  return (
    <article
      data-listing-card=""
      className="border-foreground/15 bg-background text-foreground focus-within:ring-foreground relative flex w-full flex-col overflow-hidden rounded-md border focus-within:ring-2"
    >
      <div className="bg-surface relative aspect-[4/3]">
        <ListingImage
          src={imageSrc}
          alt={item.cover?.alt ?? null}
          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
          preload={preload}
        />
        {item.isFeatured ? (
          <span className="bg-secondary text-on-secondary absolute top-2 left-2 rounded-sm px-2 py-1 text-xs font-semibold">
            {t("featured")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <Heading className="text-lg leading-snug font-semibold">
          <Link
            href={detailPath(item.operation, item.slug, locale, defaultLocale)}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {item.title}
          </Link>
        </Heading>
        <PriceLabel price={item.price} locale={locale} className="text-primary text-xl font-bold" />
        {where ? <p className="text-sm">{where}</p> : null}
        {facts.length > 0 ? <p className="mt-auto pt-2 text-sm">{facts.join(" · ")}</p> : null}
      </div>
    </article>
  );
}
