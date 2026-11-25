import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/modules/commercial/components/container";
import { Icon } from "@/modules/commercial/components/icons";
import { pill } from "@/modules/commercial/components/pill";
import { HOW_IT_WORKS } from "@/modules/commercial/content/how-it-works";
import { COMMERCIAL_PATHS, DEMO_CTA } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.howItWorks,
  title: "Cómo funciona",
  description:
    "Conocé SmartProp entero antes de decidir, armalo con tus datos y publicalo cuando lo apruebes. Y para qué te sirve en el día a día.",
});

const h2Class =
  "font-display text-[1.875rem] font-extrabold leading-[1.12] tracking-[-0.015em] sm:text-4xl";

export default function HowItWorksPage() {
  return (
    <>
      <section className="cm-hero">
        <Container className="space-y-5 py-12 sm:py-20">
          <h1 className="font-display text-[2.25rem] font-extrabold leading-[1.08] tracking-[-0.02em] text-brand-950 sm:text-5xl">
            {HOW_IT_WORKS.title}
          </h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{HOW_IT_WORKS.lead}</p>
          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:gap-5">
            <Link href={`${COMMERCIAL_PATHS.home}#demos`} className={pill({ size: "lg" })}>
              Ver los sitios de demo
            </Link>
            <Link href={DEMO_CTA.href} className="cm-link justify-center">
              {DEMO_CTA.label}
              <Icon name="arrow-right" size={18} />
            </Link>
          </div>
        </Container>
      </section>

      {/* Etapas: lo que la inmobiliaria ve y decide en cada una. */}
      <Container className="py-12 sm:py-20">
        <ol className="grid gap-12 lg:grid-cols-3 lg:gap-8">
          {HOW_IT_WORKS.phases.map((phase, phaseIndex) => (
            <li key={phase.title} className="flex flex-col gap-6">
              <div className="space-y-2 border-t-2 border-brand-700 pt-5">
                <p className="text-sm font-semibold uppercase tracking-[0.08em] text-brand-700">
                  <span className="num">{phaseIndex + 1}</span> · {phase.label}
                </p>
                <h2
                  id={`phase-${String(phaseIndex)}`}
                  className="font-display text-2xl font-extrabold tracking-[-0.015em] text-brand-950"
                >
                  {phase.title}
                </h2>
              </div>
              <ul className="space-y-5">
                {phase.steps.map((step) => (
                  <li key={step.title} className="flex gap-4">
                    <span className="bg-metal mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-white">
                      <Icon name="check" size={16} />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-display text-lg font-bold">{step.title}</h3>
                      <p className="text-muted-foreground">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </Container>

      {/* Casos de uso: situaciones reales y lo que el producto muestra para resolverlas. */}
      <section aria-labelledby="use-cases-title" className="bg-white">
        <Container className="space-y-10 py-16 sm:py-24">
          <div className="max-w-2xl space-y-4">
            <h2 id="use-cases-title" className={h2Class}>
              {HOW_IT_WORKS.useCases.title}
            </h2>
            <p className="text-lg text-muted-foreground">{HOW_IT_WORKS.useCases.lead}</p>
          </div>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {HOW_IT_WORKS.useCases.items.map((item) => (
              <li
                key={item.situation}
                className="flex flex-col gap-3 rounded-lg bg-background p-6 shadow-card"
              >
                <h3 className="font-display text-lg font-bold leading-snug text-brand-950">
                  {item.situation}
                </h3>
                <p className="text-muted-foreground">{item.answer}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <Container className="py-12 sm:py-20">
        <section
          aria-labelledby="next-title"
          className="flex flex-col items-start gap-6 rounded-lg bg-white p-6 shadow-card sm:p-8 md:flex-row md:items-center md:justify-between"
        >
          <div className="max-w-xl space-y-2">
            <h2 id="next-title" className="font-display text-2xl font-bold tracking-[-0.015em]">
              ¿Lo querés ver con tus propiedades en mente?
            </h2>
            <p className="text-muted-foreground">
              Coordinamos una llamada, te mostramos el panel y resolvemos tus dudas. Sin compromiso.
            </p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center sm:gap-5">
            <Link href={DEMO_CTA.href} className={pill({ size: "lg" })}>
              {DEMO_CTA.label}
            </Link>
            <Link href={COMMERCIAL_PATHS.plans} className="cm-link justify-center">
              Ver planes
              <Icon name="arrow-right" size={18} />
            </Link>
          </div>
        </section>
      </Container>
    </>
  );
}
