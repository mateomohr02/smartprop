import type { Metadata } from "next";
import Link from "next/link";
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
    <div className="space-y-8">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">{HOW_IT_WORKS.title}</h1>
        <p className="max-w-2xl text-muted-foreground">{HOW_IT_WORKS.lead}</p>
      </header>

      <ol className="space-y-4">
        {HOW_IT_WORKS.steps.map((step, index) => (
          <li
            key={step.title}
            className="flex gap-4 rounded-lg border border-border bg-surface p-5"
          >
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
            >
              {index + 1}
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold">{step.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <section aria-labelledby="after-title" className="space-y-2">
        <h2 id="after-title" className="text-xl font-semibold">
          {HOW_IT_WORKS.after.title}
        </h2>
        <p className="text-muted-foreground">{HOW_IT_WORKS.after.text}</p>
      </section>

      <p>
        <Link
          href={DEMO_CTA.href}
          className="inline-flex h-11 items-center rounded-md bg-primary px-6 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          {DEMO_CTA.label}
        </Link>{" "}
        <Link
          href={COMMERCIAL_PATHS.plans}
          className="ml-3 text-primary underline underline-offset-2"
        >
          Ver planes
        </Link>
      </p>
    </div>
  );
}
