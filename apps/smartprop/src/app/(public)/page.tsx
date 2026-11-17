import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Container } from "@/modules/commercial/components/container";
import {
  LeadsMock,
  MetricsMock,
  PanelHomeMock,
  SiteMock,
} from "@/modules/commercial/components/mocks";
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

const MOCKS = { sitio: SiteMock, crm: LeadsMock, metricas: MetricsMock } as const;

const eyebrowClass = "text-sm font-medium text-primary";
const h2Class = "text-3xl font-semibold leading-tight sm:text-4xl";

function Check() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="mt-0.5 shrink-0 text-primary"
    >
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

export default function CommercialHomePage() {
  return (
    <>
      <section aria-labelledby="hero-title" className="bg-surface">
        <Container className="grid items-center gap-12 py-14 sm:py-20 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:py-28">
          <div className="space-y-6">
            <p className={eyebrowClass}>{HOME.hero.eyebrow}</p>
            <h1
              id="hero-title"
              className="max-w-xl text-[2.25rem] font-semibold leading-[1.1] tracking-tight sm:text-5xl"
            >
              {HOME.hero.title}
            </h1>
            <p className="max-w-lg text-lg text-muted-foreground">{HOME.hero.lead}</p>
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:gap-6">
              <Link href={DEMO_CTA.href} className={buttonVariants({ size: "lg" })}>
                {DEMO_CTA.label}
              </Link>
              <Link
                href={COMMERCIAL_PATHS.plans}
                className="inline-flex min-h-11 items-center justify-center font-medium text-primary underline-offset-4 hover:underline"
              >
                Ver planes
              </Link>
            </div>
          </div>
          <PanelHomeMock />
        </Container>
      </section>

      {HOME.features.map((feature, index) => {
        const Mock = MOCKS[feature.id];
        return (
          <section
            key={feature.id}
            id={feature.id}
            aria-labelledby={`${feature.id}-title`}
            className={index % 2 === 0 ? "bg-background" : "bg-surface"}
          >
            <Container className="grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-2 lg:gap-20">
              <div className={cn("space-y-5", index % 2 === 1 && "lg:order-2")}>
                <p className={eyebrowClass}>{feature.eyebrow}</p>
                <h2 id={`${feature.id}-title`} className={h2Class}>
                  {feature.title}
                </h2>
                <p className="max-w-md text-lg text-muted-foreground">{feature.text}</p>
                <ul className="space-y-2.5 pt-1">
                  {feature.points.map((point) => (
                    <li key={point} className="flex items-start gap-3">
                      <Check />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Mock />
            </Container>
          </section>
        );
      })}

      <section
        aria-labelledby="problem-title"
        className="on-dark bg-sidebar text-sidebar-foreground"
      >
        <Container className="py-16 sm:py-24">
          <div className="max-w-2xl space-y-5">
            <p className="text-sm font-medium text-sidebar-muted">{HOME.problem.eyebrow}</p>
            <h2 id="problem-title" className={cn(h2Class, "text-white")}>
              {HOME.problem.title}
            </h2>
            <p className="text-lg text-sidebar-muted">{HOME.problem.lead}</p>
          </div>
          <ol className="mt-12 grid gap-8 md:grid-cols-3 md:gap-10">
            {HOME.problem.items.map((item, index) => (
              <li key={item.title} className="border-t border-sidebar-border pt-5">
                <span aria-hidden="true" className="num text-sm text-sidebar-muted">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-3 text-xl font-semibold text-white">{item.title}</h3>
                <p className="mt-2 text-sidebar-muted">{item.text}</p>
              </li>
            ))}
          </ol>
        </Container>
      </section>

      <section aria-labelledby="model-title" className="bg-background">
        <Container className="grid gap-10 py-16 sm:py-24 lg:grid-cols-2 lg:gap-20">
          <div className="space-y-5">
            <p className={eyebrowClass}>{HOME.model.eyebrow}</p>
            <h2 id="model-title" className={h2Class}>
              {HOME.model.title}
            </h2>
            <p>
              <Link
                href={COMMERCIAL_PATHS.howItWorks}
                className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
              >
                Cómo funciona
              </Link>
            </p>
          </div>
          <div className="space-y-8">
            <ul>
              {HOME.model.items.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-3 border-t border-border py-5 text-lg first:border-t-0 first:pt-0"
                >
                  <Check />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-2 rounded-lg border border-border bg-surface p-5">
              <h3 className="font-semibold">{HOME.upcoming.title}</h3>
              <p className="text-sm text-muted-foreground">{HOME.upcoming.text}</p>
            </div>
          </div>
        </Container>
      </section>

      <section aria-labelledby="cta-title" className="bg-surface">
        <Container className="flex flex-col items-start gap-6 py-16 sm:py-24 md:flex-row md:items-center md:justify-between md:gap-12">
          <div className="max-w-xl space-y-3">
            <h2 id="cta-title" className={h2Class}>
              {HOME.cta.title}
            </h2>
            <p className="text-lg text-muted-foreground">{HOME.cta.text}</p>
          </div>
          <Link
            href={DEMO_CTA.href}
            className={cn(buttonVariants({ size: "lg" }), "w-full md:w-auto")}
          >
            {DEMO_CTA.label}
          </Link>
        </Container>
      </section>
    </>
  );
}
