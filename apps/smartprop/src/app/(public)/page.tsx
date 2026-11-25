import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { ContactDetails } from "@/modules/commercial/components/contact-details";
import { DemosSection } from "@/modules/commercial/components/demos-section";
import { Container } from "@/modules/commercial/components/container";
import { Icon } from "@/modules/commercial/components/icons";
import {
  LeadsMock,
  MetricsMock,
  PanelHomeMock,
  SiteMock,
} from "@/modules/commercial/components/mocks";
import { pill } from "@/modules/commercial/components/pill";
import { UseCasesSection } from "@/modules/commercial/components/use-cases-section";
import { HOME } from "@/modules/commercial/content/home";
import { BRAND, COMMERCIAL_PATHS, DEMO_CTA, LOGIN_LINK } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.home,
  title: `${BRAND.name}, el sitio y el panel para tu inmobiliaria`,
  description:
    "Sitio web propio, gestión de propiedades, CRM de consultas y métricas para inmobiliarias. Sin límites de propiedades, leads ni usuarios.",
  absoluteTitle: true,
});

const MOCKS = { sitio: SiteMock, crm: LeadsMock, metricas: MetricsMock } as const;

const h2Class =
  "font-display text-[1.875rem] font-extrabold leading-[1.12] tracking-[-0.015em] sm:text-4xl";

export default function CommercialHomePage() {
  return (
    <>
      {/* Hero: blanco con halo del azul de marca; a la derecha, el panel nuevo con datos de ejemplo. */}
      <section aria-labelledby="hero-title" className="cm-hero overflow-hidden">
        <Container className="grid items-center gap-12 py-12 sm:py-16 lg:grid-cols-[1fr_1.1fr] lg:gap-14 lg:py-24">
          <div className="space-y-6">
            <h1
              id="hero-title"
              className="max-w-[18ch] font-display text-[2.375rem] font-extrabold leading-[1.06] tracking-[-0.02em] text-brand-950 sm:text-5xl lg:text-[3.5rem]"
            >
              {HOME.hero.title}
            </h1>
            <p className="max-w-lg text-lg text-muted-foreground">{HOME.hero.lead}</p>
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center">
              <Link href={DEMO_CTA.href} className={pill({ size: "lg" })}>
                {HOME.hero.pilotLabel}
              </Link>
              <Link href={LOGIN_LINK.href} className={pill({ variant: "ghost", size: "lg" })}>
                {LOGIN_LINK.label}
              </Link>
            </div>
          </div>
          <div className="lg:-translate-y-3">
            <PanelHomeMock className="cm-rise" />
          </div>
        </Container>
      </section>

      {/* Banda oscura del producto: tres funciones, cada una con su maqueta. */}
      <section aria-labelledby="product-title" className="cm-band on-dark">
        <Container className="py-16 sm:py-24">
          <div className="max-w-2xl space-y-4">
            <h2 id="product-title" className={cn(h2Class, "text-white")}>
              {HOME.product.title}
            </h2>
            <p className="text-lg text-[#c9dafb]">{HOME.product.lead}</p>
          </div>

          <div className="mt-14 space-y-16 sm:mt-20 sm:space-y-24">
            {HOME.features.map((feature, index) => {
              const Mock = MOCKS[feature.id];
              return (
                <div
                  key={feature.id}
                  id={feature.id}
                  className="grid items-center gap-8 scroll-mt-24 lg:grid-cols-2 lg:gap-20"
                >
                  <div className={cn("space-y-5", index % 2 === 1 && "lg:order-2")}>
                    <span className="cm-chip">
                      <Icon name={feature.icon} size={22} />
                    </span>
                    <h3 className="font-display text-2xl font-bold leading-tight tracking-[-0.015em] text-white sm:text-3xl">
                      {feature.title}
                    </h3>
                    <p className="max-w-md text-lg text-[#c9dafb]">{feature.text}</p>
                    <ul className="space-y-2.5 pt-1">
                      {feature.points.map((point) => (
                        <li key={point} className="flex items-start gap-3">
                          <Icon name="check" size={20} className="mt-0.5 shrink-0 text-brand-300" />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Mock />
                </div>
              );
            })}
          </div>
        </Container>
      </section>

      {/* Casos de uso: situaciones reales y lo que el producto muestra para resolverlas. */}
      <UseCasesSection />

      {/* Demos: un sitio de demostracion por plantilla (D44). */}
      <DemosSection />

      {/* El problema. */}
      <section aria-labelledby="problem-title" className="bg-white">
        <Container className="grid gap-10 py-16 sm:py-24 lg:grid-cols-[1fr_1.1fr] lg:gap-20">
          <div className="space-y-5 lg:sticky lg:top-28 lg:self-start">
            <h2 id="problem-title" className={h2Class}>
              {HOME.problem.title}
            </h2>
            <p className="max-w-lg text-lg text-muted-foreground">{HOME.problem.lead}</p>
          </div>
          <ul>
            {HOME.problem.items.map((item) => (
              <li
                key={item.title}
                className="flex gap-5 border-t border-border py-7 first:border-t-0 first:pt-0 last:pb-0"
              >
                <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary-soft text-brand-700">
                  <Icon name={item.icon} size={22} />
                </span>
                <div className="min-w-0 space-y-1.5">
                  <h3 className="font-display text-xl font-bold tracking-[-0.015em]">
                    {item.title}
                  </h3>
                  <p className="text-muted-foreground">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      {/* SmartProp es el primero, no el unico. */}
      <section aria-labelledby="first-title" className="bg-background">
        <Container className="grid gap-10 py-16 sm:py-24 lg:grid-cols-2 lg:gap-20">
          <div className="space-y-5">
            <h2 id="first-title" className={h2Class}>
              {HOME.first.title}
            </h2>
            <p className="max-w-xl text-lg text-muted-foreground">{HOME.first.lead}</p>
          </div>
          <ol className="space-y-4 lg:pt-2">
            {HOME.first.items.map((item) => (
              <li
                key={item.title}
                className={cn(
                  "flex gap-4 rounded-lg p-5 sm:p-6",
                  item.active ? "bg-white shadow-card" : "bg-transparent",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-2 size-3 shrink-0 rounded-full",
                    item.active ? "bg-metal" : "bg-[#b4c0d6]",
                  )}
                />
                <div className="space-y-1">
                  <h3 className="font-display text-lg font-bold">{item.title}</h3>
                  <p className="text-muted-foreground">{item.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      {/* El modelo, sin letra chica. */}
      <section aria-labelledby="model-title" className="bg-white">
        <Container className="grid gap-10 py-16 sm:py-24 lg:grid-cols-2 lg:gap-20">
          <div className="space-y-5">
            <h2 id="model-title" className={h2Class}>
              {HOME.model.title}
            </h2>
            <p>
              <Link href={COMMERCIAL_PATHS.howItWorks} className="cm-link">
                Cómo funciona
                <Icon name="arrow-right" size={18} />
              </Link>
            </p>
          </div>
          <div className="space-y-8">
            <ul>
              {HOME.model.items.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-4 border-t border-border py-5 text-lg first:border-t-0 first:pt-0"
                >
                  <span className="bg-metal mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-white">
                    <Icon name="check" size={16} />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-2 rounded-lg border border-dashed border-input p-5">
              <h3 className="font-display font-bold">{HOME.upcoming.title}</h3>
              <p className="text-sm text-muted-foreground">{HOME.upcoming.text}</p>
            </div>
          </div>
        </Container>
      </section>

      {/* Contacto. */}
      <section aria-labelledby="cta-title" className="cm-halo-soft">
        <Container className="grid gap-10 py-16 sm:py-24 lg:grid-cols-2 lg:items-center lg:gap-20">
          <div className="space-y-5">
            <h2 id="cta-title" className={h2Class}>
              {HOME.cta.title}
            </h2>
            <p className="max-w-lg text-lg text-muted-foreground">{HOME.cta.text}</p>
            <div className="pt-2">
              <Link href={DEMO_CTA.href} className={pill({ size: "lg" })}>
                {HOME.hero.pilotLabel}
              </Link>
            </div>
          </div>
          <div className="rounded-lg bg-white p-6 shadow-card sm:p-8">
            <ContactDetails />
          </div>
        </Container>
      </section>
    </>
  );
}
