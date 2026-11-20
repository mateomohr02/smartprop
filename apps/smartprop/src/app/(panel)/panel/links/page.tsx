import type { Metadata } from "next";
import { ROUTES } from "@/config/routes";
import { loadListingOptions } from "@/modules/lead/server/loaders";
import { UtmGenerator } from "@/modules/metric/components/utm-generator";
import { MESSAGES } from "@/modules/metric/messages";

export const metadata: Metadata = {
  title: "Links con UTM",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * P7 · Links con UTM. Solo se ofrecen las publicaciones activas (`published`): una pausada, cerrada o en borrador no
 * tiene pagina publica a la que llevar. Quien arma el link (dominio del tenant, URL de la publicacion) es la API.
 */
export default async function UtmLinksPage() {
  const t = MESSAGES.utm;
  const options = await loadListingOptions(ROUTES.utmLinks);
  const listings = options.filter((listing) => listing.status === "published");
  return (
    <section className="max-w-4xl space-y-4" aria-labelledby="titulo-links">
      <div className="space-y-1">
        <h1 id="titulo-links" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <UtmGenerator listings={listings} />
    </section>
  );
}
