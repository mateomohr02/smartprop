import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatExpenses } from "@/lib/format/price";
import { detailPath } from "@/lib/routes/site-routes";
import { ListingImage, locationLabel, PriceLabel } from "../behavior";
import type { ListingCardViewProps } from "../types";

/**
 * Tarjeta de propiedad de `essential`: pensada para escanear. En pantallas chicas es una fila (foto cuadrada a la
 * izquierda, datos a la derecha: mas propiedades por pantalla); desde 640 px es vertical (foto 4:3 y datos). Los datos
 * clave (precio, superficie, ambientes) van en la fuente de cifras. Un solo enlace (el titulo) cubre toda la tarjeta.
 */
export function EssentialListingCard({
  item,
  imageSrc,
  locale,
  defaultLocale,
  heading,
  preload = false,
}: ListingCardViewProps) {
  const t = useTranslations("card");
  const to = useTranslations("operation");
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
      className="ess-card border-line bg-background text-foreground relative flex w-full flex-row overflow-hidden rounded-md border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 sm:flex-col"
    >
      <div className="ess-photo bg-surface relative min-h-[7.5rem] w-[7.5rem] shrink-0 self-stretch overflow-hidden sm:aspect-[4/3] sm:min-h-0 sm:w-full sm:self-auto">
        <ListingImage
          src={imageSrc}
          alt={item.cover?.alt ?? null}
          sizes="(min-width: 1280px) 22vw, (min-width: 1024px) 30vw, (min-width: 640px) 46vw, 120px"
          preload={preload}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
          <span>{to(item.operation)}</span>
          {item.isFeatured ? (
            <span className="bg-primary text-on-primary rounded-sm px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold">
              {t("featured")}
            </span>
          ) : null}
        </p>
        <PriceLabel
          price={item.price}
          locale={locale}
          className="ess-num text-lg leading-tight font-semibold"
        />
        {item.expensesAmountArs !== null ? (
          <p className="text-muted ess-num text-xs">
            {t("expenses", { amount: formatExpenses(item.expensesAmountArs, locale) })}
          </p>
        ) : null}
        <Heading className="line-clamp-2 text-sm leading-snug font-medium tracking-normal">
          <Link
            href={detailPath(item.operation, item.slug, locale, defaultLocale)}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {item.title}
          </Link>
        </Heading>
        {where ? <p className="text-muted line-clamp-1 text-xs">{where}</p> : null}
        {item.financingAvailable ? (
          <p className="border-line mt-0.5 w-fit rounded-sm border px-1.5 py-0.5 text-[0.6875rem] leading-tight font-medium">
            {t("financing")}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <ul className="border-line ess-num mt-auto flex flex-wrap gap-x-3 gap-y-0.5 border-t pt-2 text-xs">
            {facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </article>
  );
}
