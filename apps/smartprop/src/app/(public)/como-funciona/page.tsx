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
    "De la primera llamada a tu sitio publicado en tu propio dominio: los pasos para empezar con SmartProp.",
});

export default function HowItWorksPage() {
  const last = HOW_IT_WORKS.steps.length - 1;
  return (
    <>
      <section className="cm-hero">
        <Container className="space-y-5 py-12 sm:py-20">
          <h1 className="font-display text-[2.25rem] font-extrabold leading-[1.08] tracking-[-0.02em] text-brand-950 sm:text-5xl">
            {HOW_IT_WORKS.title}
          </h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{HOW_IT_WORKS.lead}</p>
        </Container>
      </section>

      <Container className="py-12 sm:py-20">
        <ol className="max-w-3xl">
          {HOW_IT_WORKS.steps.map((step, index) => (
            <li key={step.title} className="relative flex gap-5 pb-9 last:pb-0 sm:gap-7">
              {index < last ? (
                <span
                  aria-hidden="true"
                  className="absolute left-5 top-12 bottom-1 w-px bg-brand-100"
                />
              ) : null}
              <span
                aria-hidden="true"
                className="num bg-metal relative flex size-10 shrink-0 items-center justify-center rounded-full font-display text-base font-extrabold text-white"
              >
                {index + 1}
              </span>
              <div className="min-w-0 space-y-1.5 pt-1.5">
                <h2 className="font-display text-xl font-bold tracking-[-0.015em]">{step.title}</h2>
                <p className="text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <section
          aria-labelledby="after-title"
          className="mt-14 flex flex-col items-start gap-6 rounded-lg bg-white p-6 shadow-card sm:p-8 md:flex-row md:items-center md:justify-between"
        >
          <div className="max-w-xl space-y-2">
            <h2 id="after-title" className="font-display text-2xl font-bold tracking-[-0.015em]">
              {HOW_IT_WORKS.after.title}
            </h2>
            <p className="text-muted-foreground">{HOW_IT_WORKS.after.text}</p>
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
