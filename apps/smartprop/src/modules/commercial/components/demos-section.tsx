import Image from "next/image";
import Link from "next/link";
import { BASE_PATH } from "@/config/routes";
import { DEMOS_COPY } from "../content/demos";
import { DEMO_CTA } from "../content/site";
import { getDemoSites, type DemoSite } from "../lib/demo-sites";
import { Container } from "./container";
import { Icon } from "./icons";
import { pill } from "./pill";

/**
 * Next no antepone el basePath a las imagenes que no optimiza (los SVG se sirven tal cual), asi que se agrega a mano;
 * las capturas raster (.webp) pasan por el optimizador, que ya lo maneja.
 */
function previewProps(image: string) {
  return image.endsWith(".svg")
    ? { src: `${BASE_PATH}${image}`, unoptimized: true }
    : { src: image };
}

function DemoCard({ site }: { site: DemoSite }) {
  const titleId = `demo-${site.variant}-title`;
  return (
    <article
      aria-labelledby={titleId}
      data-demo={site.variant}
      className="flex w-full min-w-0 flex-col overflow-hidden rounded-lg bg-white shadow-card"
    >
      <div className="aspect-[8/5] w-full bg-muted">
        <Image
          {...previewProps(site.image)}
          alt={`Vista previa del sitio de ${site.name}, con la plantilla ${site.templateLabel.toLowerCase()}`}
          width={800}
          height={500}
          sizes="(min-width: 1152px) 352px, (min-width: 768px) 45vw, 100vw"
          className="size-full object-cover"
        />
      </div>
      <div className="flex flex-1 flex-col gap-5 p-6">
        <div className="space-y-2">
          <p className="text-sm font-semibold text-brand-700">Plantilla {site.templateLabel}</p>
          <h3
            id={titleId}
            className="font-display text-xl font-bold tracking-[-0.015em] text-brand-950"
          >
            {site.name}
          </h3>
          <p className="text-muted-foreground">{site.style}</p>
        </div>
        <div className="mt-auto">
          {site.url ? (
            <a
              href={site.url}
              target="_blank"
              rel="noopener"
              className={pill({ variant: "ghost", block: true, wrap: true, size: "sm" })}
            >
              {DEMOS_COPY.viewLabel}
              <span className="sr-only"> de {site.name} (se abre en una pestaña nueva)</span>
            </a>
          ) : (
            <p className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-dashed border-input px-5 text-[0.9375rem] font-semibold text-muted-foreground">
              {DEMOS_COPY.comingSoon}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

/** Seccion «Demos» de la landing (D44): una card por sitio de demo. Las URLs salen del entorno y se validan. */
export function DemosSection({ sites = getDemoSites() }: { sites?: readonly DemoSite[] }) {
  return (
    <section id="demos" aria-labelledby="demos-title" className="scroll-mt-20 bg-background">
      <Container className="py-16 sm:py-24">
        <div className="max-w-2xl space-y-4">
          <h2
            id="demos-title"
            className="font-display text-[1.875rem] font-extrabold leading-[1.12] tracking-[-0.015em] sm:text-4xl"
          >
            {DEMOS_COPY.title}
          </h2>
          <p className="text-lg text-muted-foreground">{DEMOS_COPY.lead}</p>
        </div>
        <ul className="mt-10 grid gap-6 sm:mt-14 md:grid-cols-2 lg:grid-cols-3 lg:gap-8">
          {sites.map((site) => (
            <li key={site.variant} className="flex min-w-0">
              <DemoCard site={site} />
            </li>
          ))}
        </ul>
        <p className="mt-10 flex flex-wrap items-center gap-x-3 text-muted-foreground">
          {DEMOS_COPY.panelNote}
          <Link href={DEMO_CTA.href} className="cm-link">
            {DEMOS_COPY.panelLink}
            <Icon name="arrow-right" size={18} />
          </Link>
        </p>
      </Container>
    </section>
  );
}
