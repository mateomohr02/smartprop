import type { PublicListingDetailDto } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatExpenses } from "@/lib/format/price";
import { listingDescriptionOrTitle } from "@/modules/property/lib/description";
import { ArrowLeftIcon, BankIcon, CheckIcon, MapPinIcon } from "@/modules/ui/icons";
import { ContactBar, ContactPanel, LazyMap, PropertyGallery } from "../behavior";
import type { PropertyDetailViewProps } from "../types";
import { ED_LABEL, ED_RULE, ED_WRAP, Marginal, splitParagraphs } from "./ui";

type FactKey = "coveredM2" | "totalM2" | "bedrooms" | "rooms" | "bathrooms";
const FACTS: ReadonlyArray<{ key: FactKey; unit: "m2" | "count" }> = [
  { key: "coveredM2", unit: "m2" },
  { key: "totalM2", unit: "m2" },
  { key: "bedrooms", unit: "count" },
  { key: "rooms", unit: "count" },
  { key: "bathrooms", unit: "count" },
];

/** Ficha tecnica: lista de definiciones entre filetes con solo lo que la publicacion tiene cargado. */
function Ficha({ listing }: { listing: PublicListingDetailDto }) {
  const t = useTranslations("property");
  const rows: Array<{ label: string; value: string }> = [];
  for (const { key, unit } of FACTS) {
    const value = listing[key];
    if (value === null || value === 0) continue;
    rows.push({ label: t(key), value: unit === "m2" ? `${String(value)} m²` : String(value) });
  }
  if (listing.ageYears !== null) {
    rows.push({ label: t("age"), value: t("ageValue", { count: listing.ageYears }) });
  }
  if (listing.condition) {
    rows.push({ label: t("condition"), value: t(`conditions.${listing.condition}`) });
  }
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="facts-title" className="mt-8">
      <h2 id="facts-title" className="font-heading text-2xl font-normal">
        {t("facts")}
      </h2>
      <dl className="border-foreground mt-3 border-t">
        {rows.map((row) => (
          <div key={row.label} className="border-line flex items-baseline gap-3 border-b py-3.5">
            {/* Linea de puntos entre el dato y su valor (pseudo-elemento: no suma nodos a la lista). */}
            <dt className="text-muted flex flex-1 items-baseline gap-3 after:border-line after:mb-1 after:min-w-4 after:flex-1 after:border-b after:border-dotted after:content-['']">
              {row.label}
            </dt>
            <dd className="sp-num font-heading text-xl">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Ficha de propiedad como un articulo: la galeria amplia a todo el ancho y, debajo, dos columnas. En la principal el
 * encabezado (titulo enorme y, debajo, operacion y ubicacion), la descripcion, comodidades, ambientes, mapa y otros
 * idiomas; en la lateral, el precio, las expensas, la ficha de datos y el contacto (WhatsApp, telefono y formulario,
 * comportamiento compartido). Sin datos del agente: el contacto es el de la inmobiliaria.
 */
export function EditorialPropertyDetail({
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
  const paragraphs = splitParagraphs(listingDescriptionOrTitle(listing));
  const price = priceText ?? t("consultPrice");
  const expenses =
    listing.expensesAmountArs !== null
      ? t("expenses", { amount: formatExpenses(listing.expensesAmountArs, locale) })
      : null;
  return (
    <article className={`ed-detail ${ED_WRAP} pt-2 pb-20 sm:pb-28`}>
      <Link
        href={backHref}
        className={`text-muted hover:text-foreground inline-flex min-h-11 items-center gap-2 transition-colors ${ED_LABEL}`}
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      <div className="ed-gallery mt-2">
        <PropertyGallery images={images} labels={ui.gallery} />
      </div>

      <div className="mt-12 grid items-start gap-x-12 gap-y-14 lg:mt-16 lg:grid-cols-[minmax(0,1fr)_25rem] xl:gap-x-20">
        <div className="min-w-0 space-y-14 lg:space-y-16">
          <header>
            <h1 className="font-heading text-[clamp(2.375rem,1.3rem+4.2vw,4.75rem)] leading-[1] font-light tracking-[-0.03em] text-balance">
              {listing.title}
            </h1>
            <p className="text-muted mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 text-lg">
              <span className="text-foreground flex items-center gap-2.5 font-medium">
                <span aria-hidden="true" className="bg-tertiary size-2.5 shrink-0" />
                {to(listing.operation)}
              </span>
              {where || address ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="flex items-center gap-2">
                    <MapPinIcon className="shrink-0" />
                    <span>
                      <span className="sr-only">{t("locationLabel")}: </span>
                      {[address, where].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </>
              ) : null}
              {listing.isFeatured ? (
                <span className={`bg-secondary text-on-secondary px-3 py-1.5 ${ED_LABEL}`}>
                  {tp("featured")}
                </span>
              ) : null}
            </p>
            {/* En pantallas chicas el precio va junto al titular; desde 1024 px, arriba de la columna lateral. */}
            <p
              className={`${ED_RULE} font-heading sp-num mt-8 pt-6 text-[2.5rem] leading-none font-light tracking-[-0.02em] lg:hidden`}
            >
              {price}
              {expenses ? (
                <span className="text-muted font-body mt-3 block text-base tracking-normal">
                  {expenses}
                </span>
              ) : null}
            </p>
          </header>

          {listing.financingAvailable ? (
            <section aria-labelledby="financing-title" className="bg-surface flex gap-4 p-5 sm:p-6">
              <BankIcon className="mt-1 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h2 id="financing-title" className="font-heading text-2xl">
                  {t("financing")}
                </h2>
                {listing.financingDetail ? (
                  <p className="text-muted mt-2 text-pretty whitespace-pre-line">
                    {listing.financingDetail}
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          <Marginal id="description-title" title={t("description")}>
            <div className="max-w-[62ch] space-y-6 text-lg leading-[1.7]">
              {paragraphs.map((paragraph, index) => (
                <p
                  key={index}
                  className={`whitespace-pre-line ${index === 0 ? "font-heading text-[1.375rem] leading-[1.5] sm:text-[1.625rem]" : "text-muted"}`}
                >
                  {paragraph}
                </p>
              ))}
            </div>
          </Marginal>

          {listing.amenities.length > 0 ? (
            <Marginal id="amenities-title" title={t("amenities")}>
              <ul className="grid gap-x-10 sm:grid-cols-2">
                {listing.amenities.map((amenity) => (
                  <li
                    key={amenity.slug}
                    className="border-line flex items-center gap-3 border-b py-3.5"
                  >
                    <CheckIcon width={18} height={18} className="shrink-0" />
                    {amenity.name}
                  </li>
                ))}
              </ul>
            </Marginal>
          ) : null}

          {listing.roomDetails.length > 0 ? (
            <Marginal id="rooms-title" title={t("roomDetails")}>
              <ul className="sp-num grid gap-x-10 sm:grid-cols-2">
                {listing.roomDetails.map((room) => (
                  <li
                    key={room.slug}
                    className="border-line flex items-baseline gap-3 border-b py-3.5"
                  >
                    <span className="after:border-line flex flex-1 items-baseline gap-3 after:mb-1 after:min-w-4 after:flex-1 after:border-b after:border-dotted after:content-['']">
                      {room.name}
                    </span>
                    <span className="font-heading text-xl">{room.quantity}</span>
                  </li>
                ))}
              </ul>
            </Marginal>
          ) : null}

          {map ? (
            <Marginal id="map-title" title={t("mapTitle")}>
              {map.point.precision === "approximate" ? (
                <p className="text-muted mb-4 text-sm">{t("mapApproximate")}</p>
              ) : null}
              <LazyMap
                single
                labels={ui.map}
                className="border-line h-80 w-full overflow-hidden border sm:h-[26rem]"
                tileUrl={map.tileUrl}
                attribution={map.attribution}
                points={[map.point]}
              />
            </Marginal>
          ) : null}

          {otherLanguages.length > 0 ? (
            <nav aria-label={t("availableIn")}>
              <p className="text-muted text-sm">{t("availableIn")}</p>
              <ul className="mt-1 flex flex-wrap gap-x-6">
                {otherLanguages.map((alternate) => (
                  <li key={alternate.locale}>
                    <Link
                      href={alternate.href}
                      lang={alternate.locale}
                      hrefLang={alternate.locale}
                      className="sp-link inline-flex min-h-11 items-center font-medium"
                    >
                      {t(`languages.${alternate.locale}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        <aside className="lg:self-stretch">
          <div className={`${ED_RULE} hidden pt-6 lg:block`}>
            <p className="font-heading sp-num text-[clamp(2.5rem,1.9rem+2.4vw,3.5rem)] leading-none font-light tracking-[-0.02em]">
              {price}
            </p>
            {expenses ? <p className="text-muted sp-num mt-3">{expenses}</p> : null}
          </div>
          <Ficha listing={listing} />
          <div className="ed-contact mt-10 lg:sticky lg:top-28">
            <ContactPanel
              contact={site.contact}
              listingTitle={listing.title}
              pageUrl={pageUrl}
              inquiry={inquiry}
            />
          </div>
        </aside>
      </div>
      <ContactBar contact={site.contact} listingTitle={listing.title} pageUrl={pageUrl} />
    </article>
  );
}
