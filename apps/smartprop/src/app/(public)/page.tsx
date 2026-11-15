import type { Metadata } from "next";
import Link from "next/link";
import { HOME } from "@/modules/commercial/content/home";
import { BRAND, COMMERCIAL_PATHS, DEMO_CTA } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.home,
  title: `${BRAND.name}, el sitio y el panel para tu inmobiliaria`,
  description:
    "Sitio web propio, gestión de propiedades, CRM de consultas y métricas para inmobiliarias. Sin límites de propiedades, leads ni usuarios.",
  absoluteTitle: true,
});

const buttonClass =
  "inline-flex h-11 items-center justify-center rounded-md px-6 text-sm font-medium";

export default function CommercialHomePage() {
  return (
    <div className="space-y-16">
      <section aria-labelledby="hero-title" className="space-y-5">
        <p className="text-sm font-medium text-muted-foreground">{HOME.hero.eyebrow}</p>
        <h1 id="hero-title" className="max-w-3xl text-4xl font-semibold tracking-tight">
          {HOME.hero.title}
        </h1>
        <p className="max-w-2xl text-lg text-muted-foreground">{HOME.hero.lead}</p>
        <div className="flex flex-wrap gap-3">
          <Link
            href={DEMO_CTA.href}
            className={`${buttonClass} bg-primary text-primary-foreground hover:opacity-90`}
          >
            {DEMO_CTA.label}
          </Link>
          <Link
            href={COMMERCIAL_PATHS.plans}
            className={`${buttonClass} border border-border hover:bg-muted`}
          >
            Ver planes
          </Link>
        </div>
      </section>

      <section aria-labelledby="product-title" className="space-y-6">
        <h2 id="product-title" className="text-2xl font-semibold">
          {HOME.product.title}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-3">
          {HOME.product.items.map((item) => (
            <li key={item.title} className="rounded-lg border border-border bg-surface p-5">
              <h3 className="font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{item.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="problem-title" className="space-y-6">
        <h2 id="problem-title" className="text-2xl font-semibold">
          {HOME.problem.title}
        </h2>
        <p className="max-w-2xl text-muted-foreground">{HOME.problem.lead}</p>
        <ul className="grid gap-4 sm:grid-cols-3">
          {HOME.problem.items.map((item) => (
            <li key={item.title} className="rounded-lg border border-border p-5">
              <h3 className="font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{item.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="model-title" className="space-y-4">
        <h2 id="model-title" className="text-2xl font-semibold">
          {HOME.model.title}
        </h2>
        <ul className="list-disc space-y-1 pl-5">
          {HOME.model.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>
          <Link
            href={COMMERCIAL_PATHS.howItWorks}
            className="text-primary underline underline-offset-2"
          >
            Cómo funciona
          </Link>
        </p>
      </section>

      <section aria-labelledby="upcoming-title" className="space-y-2 rounded-lg bg-muted p-5">
        <h2 id="upcoming-title" className="text-lg font-semibold">
          {HOME.upcoming.title}
        </h2>
        <p className="text-sm text-muted-foreground">{HOME.upcoming.text}</p>
      </section>

      <section aria-labelledby="cta-title" className="space-y-4">
        <h2 id="cta-title" className="text-2xl font-semibold">
          {HOME.cta.title}
        </h2>
        <p className="max-w-2xl text-muted-foreground">{HOME.cta.text}</p>
        <Link
          href={DEMO_CTA.href}
          className={`${buttonClass} bg-primary text-primary-foreground hover:opacity-90`}
        >
          {DEMO_CTA.label}
        </Link>
      </section>
    </div>
  );
}
