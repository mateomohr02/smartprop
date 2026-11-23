import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AreaIcon, BankIcon, BathIcon, BedIcon, MapPinIcon, RoomsIcon } from "@/modules/ui/icons";
import { formatExpenses } from "@/lib/format/price";
import { detailPath } from "@/lib/routes/site-routes";
import { locationLabel } from "../lib/view";
import { ListingImage } from "./listing-image";
import { PriceLabel } from "./price-label";

export type CardHeading = "h2" | "h3";

/**
 * Tarjeta de propiedad (S1 "Destacadas" y S2): la operacion (terciario) y "Destacada" (secundario) sobre la foto,
 * precio, expensas, titulo, ubicacion, hasta cuatro datos con icono y el distintivo de financiacion (D32). Un solo
 * enlace (el titulo) cubre toda la tarjeta con un pseudo-elemento: un lector de pantalla encuentra un enlace por
 * propiedad, no tres. Nunca muestra la direccion ni coordenadas (la API no las envia en la tarjeta).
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
  const to = useTranslations("operation");
  const Heading = heading;
  const facts: Array<{ icon: ReactNode; text: string }> = [];
  if (item.coveredM2)
    facts.push({ icon: <AreaIcon />, text: t("coveredM2", { value: item.coveredM2 }) });
  else if (item.totalM2)
    facts.push({ icon: <AreaIcon />, text: t("totalM2", { value: item.totalM2 }) });
  if (item.bedrooms)
    facts.push({ icon: <BedIcon />, text: t("bedrooms", { count: item.bedrooms }) });
  if (item.rooms) facts.push({ icon: <RoomsIcon />, text: t("rooms", { count: item.rooms }) });
  if (item.bathrooms)
    facts.push({ icon: <BathIcon />, text: t("bathrooms", { count: item.bathrooms }) });
  const where = locationLabel(item.location);

  return (
    <article
      data-listing-card=""
      className="sp-card border-line bg-background text-foreground focus-within:ring-foreground focus-within:ring-offset-background relative flex w-full flex-col overflow-hidden rounded-xl border focus-within:ring-2 focus-within:ring-offset-2"
    >
      <div className="sp-card-photo bg-surface relative aspect-[4/3] overflow-hidden">
        <ListingImage
          src={imageSrc}
          alt={item.cover?.alt ?? null}
          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
          preload={preload}
        />
        <span className="bg-tertiary text-on-tertiary absolute top-3 left-3 rounded-full px-3 py-1.5 text-xs font-semibold tracking-wide">
          {to(item.operation)}
        </span>
        {item.isFeatured ? (
          <span className="bg-secondary text-on-secondary absolute top-3 right-3 rounded-full px-3 py-1.5 text-xs font-semibold">
            {t("featured")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4 sm:p-5">
        <PriceLabel
          price={item.price}
          locale={locale}
          className="sp-num font-heading text-2xl font-bold"
        />
        {item.expensesAmountArs !== null ? (
          <p className="text-muted sp-num text-sm">
            {t("expenses", { amount: formatExpenses(item.expensesAmountArs, locale) })}
          </p>
        ) : null}
        <Heading className="mt-1 text-base leading-snug font-semibold">
          <Link
            href={detailPath(item.operation, item.slug, locale, defaultLocale)}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {item.title}
          </Link>
        </Heading>
        {where ? (
          <p className="text-muted flex items-center gap-1.5 text-sm">
            <MapPinIcon width={16} height={16} className="shrink-0" />
            {where}
          </p>
        ) : null}
        {item.financingAvailable ? (
          <p className="bg-tertiary-soft text-foreground mt-1 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold">
            <BankIcon width={14} height={14} className="text-primary" />
            {t("financing")}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <ul className="border-line text-muted sp-num mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm">
            {facts.map((fact) => (
              <li key={fact.text} className="flex items-center gap-1.5">
                <span className="text-primary">{fact.icon}</span>
                {fact.text}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </article>
  );
}
