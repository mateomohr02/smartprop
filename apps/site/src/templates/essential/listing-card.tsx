import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatExpenses } from "@/lib/format/price";
import { detailPath } from "@/lib/routes/site-routes";
import { ListingImage, locationLabel, PriceLabel } from "../behavior";
import type { ListingCardViewProps } from "../types";
import { Cota, TAG } from "./parts";

/**
 * Tarjeta de propiedad de `essential`: una ficha sin caja, para escanear. La foto lleva debajo LA COTA con la superficie
 * (la cifra que mas se compara); el precio va en cifras mono grandes. Se adapta al lugar donde esta (contenedor):
 *  - angosta (< 640 px de pantalla): fila con la foto a la izquierda;
 *  - vertical en una grilla;
 *  - fila ancha (contenedor desde 36 rem, el listado en escritorio): foto a la izquierda, datos al centro y precio a la
 *    derecha. Un solo enlace (el titulo) cubre toda la tarjeta.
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
  const area = item.coveredM2
    ? t("coveredM2", { value: item.coveredM2 })
    : item.totalM2
      ? t("totalM2", { value: item.totalM2 })
      : null;
  const facts: string[] = [];
  if (item.bedrooms) facts.push(t("bedrooms", { count: item.bedrooms }));
  if (item.rooms) facts.push(t("rooms", { count: item.rooms }));
  if (item.bathrooms) facts.push(t("bathrooms", { count: item.bathrooms }));
  const where = locationLabel(item.location);

  return (
    <article
      data-listing-card=""
      className="group/card text-foreground relative flex w-full flex-row gap-3 border-t border-line py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 sm:flex-col sm:gap-0 sm:border-t-0 sm:py-0 @xl:flex-row @xl:gap-6 @xl:border-t @xl:border-foreground @xl:py-5"
    >
      <div className="flex w-[7.5rem] shrink-0 flex-col gap-2 sm:w-full @xl:w-[17rem]">
        <div className="bg-surface relative min-h-[6.5rem] flex-1 overflow-hidden sm:aspect-[4/3] sm:flex-none">
          <ListingImage
            src={imageSrc}
            alt={item.cover?.alt ?? null}
            sizes="(min-width: 1280px) 22vw, (min-width: 1024px) 272px, (min-width: 640px) 46vw, 120px"
            preload={preload}
            className="motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out motion-safe:group-hover/card:scale-[1.02]"
          />
          {item.isFeatured ? (
            <span className="bg-secondary text-on-secondary absolute top-0 left-0 px-2 py-1 text-xs leading-none font-bold">
              {t("featured")}
            </span>
          ) : null}
        </div>
        {area ? <Cota label={area} /> : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col sm:pt-3 @xl:pt-0 @2xl:flex-row @2xl:justify-between @2xl:gap-8">
        <div className="flex flex-col items-start gap-1 @2xl:items-end @2xl:text-right @2xl:order-2">
          <span className={TAG}>{to(item.operation)}</span>
          <PriceLabel
            price={item.price}
            locale={locale}
            className="ess-num mt-1 text-xl leading-none font-bold sm:text-2xl @2xl:text-3xl"
          />
          {item.expensesAmountArs !== null ? (
            <p className="text-muted ess-num text-xs">
              {t("expenses", { amount: formatExpenses(item.expensesAmountArs, locale) })}
            </p>
          ) : null}
        </div>
        <div className="mt-2 flex min-w-0 flex-1 flex-col items-start gap-1 @2xl:order-1 @2xl:mt-0">
          <Heading className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold tracking-normal sm:text-base @2xl:text-xl">
            <Link
              href={detailPath(item.operation, item.slug, locale, defaultLocale)}
              className="decoration-2 underline-offset-4 group-hover/card:underline after:absolute after:inset-0 focus-visible:outline-none"
            >
              {item.title}
            </Link>
          </Heading>
          {where ? <p className="text-muted line-clamp-1 text-[0.8125rem]">{where}</p> : null}
          {item.financingAvailable ? (
            <p className="border-line w-fit border px-1.5 py-0.5 text-xs leading-tight font-medium">
              {t("financing")}
            </p>
          ) : null}
          {facts.length > 0 ? (
            <ul className="ess-num mt-auto flex flex-wrap gap-x-3 gap-y-0.5 pt-2 text-xs">
              {facts.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </article>
  );
}
