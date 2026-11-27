import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatExpenses } from "@/lib/format/price";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import { listingDescriptionOrTitle } from "@/modules/property/lib/description";
import { LazyMap } from "@/modules/map/components/lazy-map";
import { ContactBar } from "@/modules/property/components/contact-bar";
import { ContactPanel } from "@/modules/property/components/contact-panel";
import { PropertyFacts } from "@/modules/property/components/property-facts";
import { PropertyGallery } from "@/modules/property/components/property-gallery";
import { ArrowLeftIcon, BankIcon, CheckIcon, MapPinIcon, ReceiptIcon } from "@/modules/ui/icons";
import type { PropertyDetailViewProps } from "../types";

/**
 * Detalle de una publicacion (S3): galeria, encabezado (operacion, destacada, titulo, ubicacion, precio, expensas,
 * financiacion), caracteristicas, descripcion, comodidades, ambientes, mapa y otros idiomas; a un costado el panel de
 * contacto (WhatsApp, telefono y formulario). Sin datos del agente: el contacto es el de la inmobiliaria.
 */
export function ClassicPropertyDetail({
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
  return (
    <article className="sp-wrap pt-3 pb-16">
      <Link
        href={backHref}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      <div className="mt-2 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-10">
        <div className="min-w-0 space-y-10">
          <PropertyGallery images={images} labels={ui.gallery} />

          <header>
            <p className="flex flex-wrap items-center gap-2">
              <span className="bg-tertiary text-on-tertiary rounded-full px-3 py-1 text-xs font-semibold tracking-wide">
                {to(listing.operation)}
              </span>
              {listing.isFeatured ? (
                <span className="bg-secondary text-on-secondary rounded-full px-3 py-1 text-xs font-semibold">
                  {tp("featured")}
                </span>
              ) : null}
            </p>
            <h1 className="sp-title mt-3 text-balance">{listing.title}</h1>
            {where || address ? (
              <p className="text-muted mt-3 flex items-start gap-1.5">
                <MapPinIcon className="text-primary mt-0.5 shrink-0" />
                <span>
                  <span className="sr-only">{t("locationLabel")}: </span>
                  {[address, where].filter(Boolean).join(" · ")}
                </span>
              </p>
            ) : null}
            <div className="border-line mt-6 flex flex-wrap items-end gap-x-8 gap-y-3 border-y py-5">
              <p>
                <span className="sp-num font-heading block text-4xl font-bold sm:text-5xl">
                  {priceText ?? t("consultPrice")}
                </span>
              </p>
              {listing.expensesAmountArs !== null ? (
                <p className="text-muted sp-num flex items-center gap-2 pb-1.5">
                  <ReceiptIcon className="text-primary shrink-0" />
                  {t("expenses", { amount: formatExpenses(listing.expensesAmountArs, locale) })}
                </p>
              ) : null}
            </div>
            {listing.financingAvailable ? (
              <section
                aria-labelledby="financing-title"
                className="bg-tertiary-soft border-tertiary/30 mt-5 flex gap-4 rounded-xl border p-4 sm:p-5"
              >
                <span
                  aria-hidden="true"
                  className="bg-tertiary text-on-tertiary inline-flex size-11 shrink-0 items-center justify-center rounded-full"
                >
                  <BankIcon />
                </span>
                <div className="min-w-0">
                  <h2 id="financing-title" className="font-heading text-lg font-bold">
                    {t("financing")}
                  </h2>
                  {listing.financingDetail ? (
                    <p className="text-muted mt-1 text-pretty whitespace-pre-line">
                      {listing.financingDetail}
                    </p>
                  ) : null}
                </div>
              </section>
            ) : null}
          </header>

          <PropertyFacts listing={listing} />

          <section aria-labelledby="description-title">
            <h2 id="description-title" className="text-2xl font-bold">
              {t("description")}
            </h2>
            <div className="text-muted mt-3 max-w-prose space-y-3 leading-relaxed">
              {splitParagraphs(listingDescriptionOrTitle(listing)).map((paragraph, index) => (
                <p key={index} className="whitespace-pre-line">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>

          {listing.amenities.length > 0 ? (
            <section aria-labelledby="amenities-title">
              <h2 id="amenities-title" className="text-2xl font-bold">
                {t("amenities")}
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {listing.amenities.map((amenity) => (
                  <li
                    key={amenity.slug}
                    className="bg-primary-soft text-foreground inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium"
                  >
                    <CheckIcon width={16} height={16} className="text-primary" />
                    {amenity.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {listing.roomDetails.length > 0 ? (
            <section aria-labelledby="rooms-title">
              <h2 id="rooms-title" className="text-2xl font-bold">
                {t("roomDetails")}
              </h2>
              <ul className="border-line sp-num mt-3 grid grid-cols-2 gap-x-6 sm:grid-cols-3 [&>li]:border-b [&>li]:py-2">
                {listing.roomDetails.map((room) => (
                  <li key={room.slug}>
                    {room.quantity} × {room.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {map ? (
            <section aria-labelledby="map-title">
              <h2 id="map-title" className="text-2xl font-bold">
                {t("mapTitle")}
              </h2>
              {map.point.precision === "approximate" ? (
                <p className="text-muted mt-1 text-sm">{t("mapApproximate")}</p>
              ) : null}
              <LazyMap
                single
                labels={ui.map}
                className="border-line mt-3 h-72 w-full overflow-hidden rounded-xl border sm:h-80"
                tileUrl={map.tileUrl}
                attribution={map.attribution}
                points={[map.point]}
              />
            </section>
          ) : null}

          {otherLanguages.length > 0 ? (
            <nav aria-label={t("availableIn")}>
              <p className="font-semibold">{t("availableIn")}</p>
              <ul className="mt-1 flex flex-wrap gap-4">
                {otherLanguages.map((alternate) => (
                  <li key={alternate.locale}>
                    <Link
                      href={alternate.href}
                      lang={alternate.locale}
                      hrefLang={alternate.locale}
                      className="text-primary inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                    >
                      {t(`languages.${alternate.locale}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        <div className="lg:sticky lg:top-24 lg:self-start">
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
