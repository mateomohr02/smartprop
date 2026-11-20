import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Container } from "@/modules/commercial/components/container";
import { PlanCard } from "@/modules/commercial/components/plan-card";
import { pill } from "@/modules/commercial/components/pill";
import { PLAN_CARDS } from "@/modules/commercial/content/plans";
import { PRICING_COPY, PRICING_IS_PLACEHOLDER } from "@/modules/commercial/content/pricing";
import { COMMERCIAL_PATHS, DEMO_CTA } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.plans,
  title: "Planes y precios",
  description:
    "Planes Base y Premium de SmartProp, con el precio del abono y del setup contratando en la llamada o sin llamada. Pro y Full, próximamente.",
});

const h1Class =
  "font-display text-[2.25rem] font-extrabold leading-[1.08] tracking-[-0.02em] text-brand-950 sm:text-5xl";
const h2Class = "font-display text-2xl font-bold tracking-[-0.015em]";

export default function PlansPage() {
  const sellable = PLAN_CARDS.filter((plan) => plan.sellable);
  const upcoming = PLAN_CARDS.filter((plan) => !plan.sellable);
  return (
    <>
      <section className="cm-hero">
        <Container className="space-y-5 py-12 sm:py-20">
          <h1 className={h1Class}>Elegí tu plan</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{PRICING_COPY.intro}</p>
          {PRICING_IS_PLACEHOLDER ? (
            <Alert variant="warning" className="max-w-2xl">
              {PRICING_COPY.placeholderNotice}
            </Alert>
          ) : null}
        </Container>
      </section>

      <Container className="space-y-14 py-12 sm:py-20">
        <section aria-labelledby="available-title" className="space-y-6">
          <h2 id="available-title" className={h2Class}>
            Disponibles hoy
          </h2>
          <div className="grid gap-5 md:grid-cols-2">
            {sellable.map((plan) => (
              <PlanCard key={plan.slug} plan={plan} />
            ))}
          </div>
        </section>

        <section aria-labelledby="upcoming-title" className="space-y-6">
          <h2 id="upcoming-title" className={h2Class}>
            Lo que viene
          </h2>
          <div className="grid gap-5 md:grid-cols-2">
            {upcoming.map((plan) => (
              <PlanCard key={plan.slug} plan={plan} />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="help-title"
          className="flex flex-col items-start gap-5 border-t border-border pt-10 md:flex-row md:items-center md:justify-between"
        >
          <div className="max-w-xl space-y-2">
            <h2 id="help-title" className={h2Class}>
              ¿Dudás entre Base y Premium?
            </h2>
            <p className="text-sm text-muted-foreground">{PRICING_COPY.discountRule}</p>
          </div>
          <Link href={DEMO_CTA.href} className={pill({ size: "lg" })}>
            {DEMO_CTA.label}
          </Link>
        </section>
      </Container>
    </>
  );
}
