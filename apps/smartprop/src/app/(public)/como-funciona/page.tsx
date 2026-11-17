import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Container } from "@/modules/commercial/components/container";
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
  return (
    <>
      <section className="bg-surface">
        <Container className="space-y-5 py-14 sm:py-20">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            {HOW_IT_WORKS.title}
          </h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{HOW_IT_WORKS.lead}</p>
        </Container>
      </section>

      <Container className="py-14 sm:py-20">
        <ol className="max-w-3xl">
          {HOW_IT_WORKS.steps.map((step, index) => (
            <li
              key={step.title}
              className="grid grid-cols-[3rem_1fr] gap-4 border-t border-border py-7 first:border-t-0 first:pt-0 sm:grid-cols-[5rem_1fr] sm:gap-6"
            >
              <span
                aria-hidden="true"
                className="num text-3xl font-semibold leading-none text-primary sm:text-4xl"
              >
                {String(index + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0 space-y-1.5">
                <h2 className="text-xl font-semibold">{step.title}</h2>
                <p className="text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <section
          aria-labelledby="after-title"
          className="mt-14 flex flex-col items-start gap-6 rounded-lg border border-border bg-surface p-6 sm:p-8 md:flex-row md:items-center md:justify-between"
        >
          <div className="max-w-xl space-y-2">
            <h2 id="after-title" className="text-2xl font-semibold">
              {HOW_IT_WORKS.after.title}
            </h2>
            <p className="text-muted-foreground">{HOW_IT_WORKS.after.text}</p>
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center sm:gap-6">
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
        </section>
      </Container>
    </>
  );
}
