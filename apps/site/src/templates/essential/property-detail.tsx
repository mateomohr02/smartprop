import Link from "next/link";
import { useTranslations } from "next-intl";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import { ContactBar, ContactPanel, formatExpenses, LazyMap, PropertyGallery } from "../behavior";
import type { PropertyDetailViewProps } from "../types";
import { H1, WRAP } from "./parts";

const SECTION_TITLE = "border-foreground border-b pb-1.5 text-lg font-semibold tracking-[-0.01em]";

type FactKey = "coveredM2" | "totalM2" | "bedrooms" | "rooms" | "bathrooms";
const FACTS: ReadonlyArray<{ key: FactKey; unit: "m2" | "count" }> = [
  { key: "coveredM2", unit: "m2" },
  { key: "totalM2", unit: "m2" },
  { key: "bedrooms", unit: "count" },
  { key: "rooms", unit: "count" },
  { key: "bathrooms", unit: "count" },
];

/**
 * Detalle de una publicacion (S3): galeria compacta, encabezado con el precio en cifras, ficha tecnica como tabla
 * (etiqueta a la izquierda, valor a la derecha), descripcion, comodidades, ambientes, mapa y otros idiomas; a un
 * costado el panel de contacto (WhatsApp, telefono y formulario). Sin datos del agente: el contacto es el de la
 * inmobiliaria.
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
      value: unit === "m2" ? `${String(value)} m²` : String(value),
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

      <div className="mt-1 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-10">
        <div className="min-w-0 space-y-8">
          <PropertyGallery images={images} labels={ui.gallery} />

          <header>
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <span className="border-foreground rounded-sm border px-2 py-0.5">
                {to(listing.operation)}
              </span>
              {listing.isFeatured ? (
                <span className="bg-primary text-on-primary rounded-sm px-2 py-0.5 font-semibold">
                  {tp("featured")}
                </span>
              ) : null}
            </p>
            <h1 className={`${H1} mt-3 text-balance`}>{listing.title}</h1>
            {where || address ? (
              <p className="text-muted mt-2">
                <span className="sr-only">{t("locationLabel")}: </span>
                {[address, where].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            <div className="border-foreground mt-5 flex flex-wrap items-baseline gap-x-8 gap-y-1 border-y py-4">
              <p className="ess-num text-3xl leading-none font-semibold sm:text-4xl">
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
                className="border-line mt-4 rounded-md border p-4"
              >
                <h2 id="financing-title" className="text-base font-semibold">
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
              <h2 id="facts-title" className={SECTION_TITLE}>
                {t("facts")}
              </h2>
              <dl className="grid gap-x-10 sm:grid-cols-2">
                {rows.map((row) => (
                  <div
                    key={row.label}
                    className="border-line flex items-baseline justify-between gap-4 border-b py-2.5"
                  >
                    <dt className="text-muted text-sm">{row.label}</dt>
                    <dd className={`text-right font-medium ${row.figure ? "ess-num" : ""}`}>
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <section aria-labelledby="description-title">
            <h2 id="description-title" className={SECTION_TITLE}>
              {t("description")}
            </h2>
            <div className="mt-3 max-w-prose space-y-3 leading-relaxed">
              {splitParagraphs(listing.description).map((paragraph, index) => (
                <p key={index} className="whitespace-pre-line">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>

          {listing.amenities.length > 0 ? (
            <section aria-labelledby="amenities-title">
              <h2 id="amenities-title" className={SECTION_TITLE}>
                {t("amenities")}
              </h2>
              <ul className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
                {listing.amenities.map((amenity) => (
                  <li
                    key={amenity.slug}
                    className="border-line flex items-center gap-2.5 border-b py-2 text-sm"
                  >
                    <span aria-hidden="true" className="bg-foreground size-1.5 shrink-0" />
                    {amenity.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {listing.roomDetails.length > 0 ? (
            <section aria-labelledby="rooms-title">
              <h2 id="rooms-title" className={SECTION_TITLE}>
                {t("roomDetails")}
              </h2>
              <dl className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
                {listing.roomDetails.map((room) => (
                  <div
                    key={room.slug}
                    className="border-line flex items-baseline justify-between gap-4 border-b py-2 text-sm"
                  >
                    <dt>{room.name}</dt>
                    <dd className="ess-num font-medium">{room.quantity}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {map ? (
            <section aria-labelledby="map-title">
              <h2 id="map-title" className={SECTION_TITLE}>
                {t("mapTitle")}
              </h2>
              {map.point.precision === "approximate" ? (
                <p className="text-muted mt-2 text-sm">{t("mapApproximate")}</p>
              ) : null}
              <LazyMap
                single
                labels={ui.map}
                className="border-line mt-3 h-72 w-full overflow-hidden rounded-md border sm:h-80"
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

        <div className="lg:sticky lg:top-[4.5rem] lg:self-start">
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
