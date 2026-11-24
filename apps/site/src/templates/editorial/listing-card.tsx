import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatExpenses } from "@/lib/format/price";
import { detailPath } from "@/lib/routes/site-routes";
import { BankIcon } from "@/modules/ui/icons";
import { ListingImage, locationLabel, PriceLabel } from "../behavior";
import type { ListingCardViewProps } from "../types";
import { ED_LABEL } from "./ui";

/**
 * Tarjeta de propiedad: la foto manda (su proporcion la fija el contenedor con `--ed-ratio`; 4:5 por defecto) y debajo
 * va el pie de pagina de la foto: operacion y ubicacion en versalitas, titulo en serif, precio, datos y financiacion.
 * Un solo enlace (el titulo) cubre toda la tarjeta con un pseudo-elemento. Dentro de una lista con `.ed-count` la
 * tarjeta lleva su numero (01, 02...). Nunca muestra direccion ni coordenadas.
 */
export function EditorialListingCard({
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
  const where = locationLabel(item.location);
  const facts: string[] = [];
  if (item.coveredM2) facts.push(t("coveredM2", { value: item.coveredM2 }));
  else if (item.totalM2) facts.push(t("totalM2", { value: item.totalM2 }));
  if (item.bedrooms) facts.push(t("bedrooms", { count: item.bedrooms }));
  if (item.rooms) facts.push(t("rooms", { count: item.rooms }));
  if (item.bathrooms) facts.push(t("bathrooms", { count: item.bathrooms }));

  return (
    <article
      data-listing-card=""
      className="ed-card text-foreground has-[:focus-visible]:outline-foreground relative flex w-full flex-col outline-offset-8 has-[:focus-visible]:outline-2"
    >
      <div className="ed-photo bg-surface relative aspect-[var(--ed-ratio,4/5)] w-full">
        <ListingImage
          src={imageSrc}
          alt={item.cover?.alt ?? null}
          sizes="(min-width: 1280px) 40vw, (min-width: 640px) 50vw, 100vw"
          preload={preload}
        />
        {item.isFeatured ? (
          <span
            className={`bg-secondary text-on-secondary absolute top-0 left-0 px-3.5 py-2 ${ED_LABEL}`}
          >
            {t("featured")}
          </span>
        ) : null}
      </div>
      <div className="mt-5 flex flex-1 flex-col gap-3">
        <p className={`text-muted flex flex-wrap items-center gap-x-2.5 gap-y-1 ${ED_LABEL}`}>
          <span aria-hidden="true" className="ed-num text-foreground sp-num" />
          <span aria-hidden="true" className="bg-tertiary size-2 shrink-0" />
          <span className="text-foreground">{to(item.operation)}</span>
          {where ? (
            <>
              <span aria-hidden="true">/</span>
              <span>{where}</span>
            </>
          ) : null}
        </p>
        <Heading className="font-heading text-[1.625rem] leading-[1.12] font-normal tracking-[-0.015em] text-balance sm:text-[1.875rem]">
          <Link
            href={detailPath(item.operation, item.slug, locale, defaultLocale)}
            className="decoration-1 underline-offset-[0.2em] after:absolute after:inset-0 focus-visible:outline-none hover:underline"
          >
            {item.title}
          </Link>
        </Heading>
        <div className="border-line mt-auto flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t pt-4">
          <PriceLabel
            price={item.price}
            locale={locale}
            className="sp-num font-heading text-2xl font-normal"
          />
          {item.expensesAmountArs !== null ? (
            <p className="text-muted sp-num text-sm">
              {t("expenses", { amount: formatExpenses(item.expensesAmountArs, locale) })}
            </p>
          ) : null}
        </div>
        {facts.length > 0 ? (
          <ul className="text-muted sp-num flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {facts.map((fact, index) => (
              <li key={fact} className="flex items-center gap-3">
                {index > 0 ? <span aria-hidden="true" className="bg-line h-3 w-px" /> : null}
                {fact}
              </li>
            ))}
          </ul>
        ) : null}
        {item.financingAvailable ? (
          <p className="text-foreground flex items-center gap-2 text-sm font-medium">
            <BankIcon width={16} height={16} className="shrink-0" />
            {t("financing")}
          </p>
        ) : null}
      </div>
    </article>
  );
}
