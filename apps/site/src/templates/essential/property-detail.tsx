import Link from "next/link";
import { useTranslations } from "next-intl";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import { listingDescriptionOrTitle } from "@/modules/property/lib/description";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import { ContactBar, ContactPanel, formatExpenses, LazyMap, PropertyGallery } from "../behavior";
import type { PropertyDetailViewProps } from "../types";
import { BlockTitle, Dim, TAG, WRAP } from "./parts";

type FactKey = "coveredM2" | "totalM2" | "bedrooms" | "rooms" | "bathrooms";
const FACTS: ReadonlyArray<{ key: FactKey; unit: "m2" | "count" }> = [
  { key: "coveredM2", unit: "m2" },
  { key: "totalM2", unit: "m2" },
  { key: "bedrooms", unit: "count" },
  { key: "rooms", unit: "count" },
  { key: "bathrooms", unit: "count" },
];

/** Separador de miles de las superficies (1.200 m²), segun el idioma de la pagina. */
const NUMBER_LOCALE = { es: "es-AR", pt: "pt-BR", en: "en-US" } as const;

/** Panel de contacto (comportamiento compartido): marco de tinta de 2 px, sin sombra. */
const CONTACT_SKIN = "[&>section]:border-2 [&>section]:border-foreground [&>section]:shadow-none";

/** Un titular largo baja un escalon para que quepa en pocas lineas. */
const titleSize = (length: number): string =>
  length <= 60
    ? "text-[clamp(2rem,1.2rem+3.4vw,3.75rem)] leading-[0.98]"
    : length <= 110
      ? "text-[clamp(1.75rem,1.2rem+2.4vw,3rem)] leading-[1.02]"
      : "text-[clamp(1.5rem,1.1rem+1.6vw,2.25rem)] leading-[1.08]";

/**
 * Detalle de una publicacion (S3): galeria, encabezado con el precio en cifras enormes, ficha tecnica como tablero de
 * cifras (cada dato, grande, con su rotulo debajo), descripcion, comodidades como etiquetas, ambientes, mapa y otros
 * idiomas; a un costado el panel de contacto (WhatsApp, telefono y formulario). Sin datos del agente: el contacto es el
 * de la inmobiliaria.
 */
export function EssentialPropertyDetail({
  site,
  locale,
  listing,
  pageUrl,
  backHref,
  images,
  priceText,
  where,
  address,
  map,
  otherLanguages,
  inquiry,
  ui,
}: PropertyDetailViewProps) {
  const t = useTranslations("property");
  const to = useTranslations("operation");
  const tp = useTranslations("card");

  const rows: Array<{ label: string; value: string; figure: boolean }> = [];
  for (const { key, unit } of FACTS) {
    const value = listing[key];
    if (value === null || value === 0) continue;
    rows.push({
      label: t(key),
      value:
        unit === "m2"
          ? `${new Intl.NumberFormat(NUMBER_LOCALE[locale]).format(value)} m²`
          : String(value),
      figure: true,
    });
  }
  if (listing.ageYears !== null)
    rows.push({
      label: t("age"),
      value: t("ageValue", { count: listing.ageYears }),
      figure: false,
    });
  if (listing.condition)
    rows.push({
      label: t("condition"),
      value: t(`conditions.${listing.condition}`),
      figure: false,
    });

  return (
    <article className={`${WRAP} pt-2 pb-8`}>
      <Link
        href={backHref}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={16} height={16} />
        {t("back")}
      </Link>

      <div className="mt-1 grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-12">
        <div className="min-w-0 space-y-12">
          <div>
            <PropertyGallery images={images} labels={ui.gallery} />
            <Dim className="text-foreground mt-2 w-full" />
          </div>

          <header>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className={TAG}>{to(listing.operation)}</span>
              {listing.isFeatured ? (
                <span className="bg-secondary text-on-secondary px-2 py-1 text-xs leading-none font-bold">
                  {tp("featured")}
                </span>
              ) : null}
            </p>
            <h1
              className={`mt-4 font-bold tracking-[-0.04em] text-balance ${titleSize(listing.title.length)}`}
            >
              {listing.title}
            </h1>
            {where || address ? (
              <p className="text-muted mt-3 text-lg">
                <span className="sr-only">{t("locationLabel")}: </span>
                {[address, where].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            <div className="border-foreground mt-6 flex flex-wrap items-baseline gap-x-10 gap-y-2 border-y-2 py-5">
              <p className="ess-num text-[clamp(2.25rem,1.1rem+4.6vw,4.5rem)] leading-none font-bold tracking-[-0.04em]">
                {priceText ?? t("consultPrice")}
              </p>
              {listing.expensesAmountArs !== null ? (
                <p className="text-muted ess-num text-sm">
                  {t("expenses", { amount: formatExpenses(listing.expensesAmountArs, locale) })}
                </p>
              ) : null}
            </div>
            {listing.financingAvailable ? (
              <section
                aria-labelledby="financing-title"
                className="border-foreground mt-5 border p-4"
              >
                <h2 id="financing-title" className="text-base font-bold">
                  {t("financing")}
                </h2>
                {listing.financingDetail ? (
                  <p className="text-muted mt-1 text-pretty whitespace-pre-line">
                    {listing.financingDetail}
                  </p>
                ) : null}
              </section>
            ) : null}
          </header>

          {rows.length > 0 ? (
            <section aria-labelledby="facts-title">
              <BlockTitle id="facts-title">{t("facts")}</BlockTitle>
              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
                {rows.map((row) => (
                  <div key={row.label} className="border-line flex flex-col-reverse border-t pt-3">
                    <dt className="text-muted mt-1 text-sm">{row.label}</dt>
                    <dd
                      className={
                        row.figure
                          ? "ess-num text-[1.75rem] leading-none font-bold tracking-[-0.03em] sm:text-3xl"
                          : "text-xl leading-tight font-bold tracking-[-0.02em] sm:text-2xl"
                      }
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <section aria-labelledby="description-title">
            <BlockTitle id="description-title">{t("description")}</BlockTitle>
            <div className="mt-4 max-w-[68ch] space-y-4 text-[1.0625rem] leading-relaxed">
              {splitParagraphs(listingDescriptionOrTitle(listing)).map((paragraph, index) => (
                <p key={index} className="whitespace-pre-line">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>

          {listing.amenities.length > 0 ? (
            <section aria-labelledby="amenities-title">
              <BlockTitle id="amenities-title">{t("amenities")}</BlockTitle>
              <ul className="mt-4 flex flex-wrap gap-2">
                {listing.amenities.map((amenity) => (
                  <li
                    key={amenity.slug}
                    className="border-foreground border px-3 py-1.5 text-sm font-medium"
                  >
                    {amenity.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {listing.roomDetails.length > 0 ? (
            <section aria-labelledby="rooms-title">
              <BlockTitle id="rooms-title">{t("roomDetails")}</BlockTitle>
              <dl className="mt-3 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
                {listing.roomDetails.map((room) => (
                  <div
                    key={room.slug}
                    className="border-line flex items-baseline justify-between gap-4 border-b py-2.5 text-sm"
                  >
                    <dt>{room.name}</dt>
                    <dd className="ess-num font-bold">{room.quantity}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {map ? (
            <section aria-labelledby="map-title">
              <BlockTitle id="map-title">{t("mapTitle")}</BlockTitle>
              {map.point.precision === "approximate" ? (
                <p className="text-muted mt-3 text-sm">{t("mapApproximate")}</p>
              ) : null}
              <LazyMap
                single
                labels={ui.map}
                className="border-foreground mt-4 h-72 w-full overflow-hidden border-2 sm:h-96"
                tileUrl={map.tileUrl}
                attribution={map.attribution}
                points={[map.point]}
              />
            </section>
          ) : null}

          {otherLanguages.length > 0 ? (
            <nav aria-label={t("availableIn")}>
              <p className="text-sm font-semibold">{t("availableIn")}</p>
              <ul className="flex flex-wrap gap-x-5">
                {otherLanguages.map((alternate) => (
                  <li key={alternate.locale}>
                    <Link
                      href={alternate.href}
                      lang={alternate.locale}
                      hrefLang={alternate.locale}
                      className="text-foreground inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                    >
                      {t(`languages.${alternate.locale}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        <div className={`lg:sticky lg:top-[4.5rem] lg:self-start ${CONTACT_SKIN}`}>
          <ContactPanel
            contact={site.contact}
            listingTitle={listing.title}
            pageUrl={pageUrl}
            inquiry={inquiry}
          />
        </div>
      </div>
      <ContactBar contact={site.contact} listingTitle={listing.title} pageUrl={pageUrl} />
    </article>
  );
}
