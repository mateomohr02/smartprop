import type { Metadata } from "next";
import { Alert } from "@/components/ui/alert";
import { PlanCard } from "@/modules/commercial/components/plan-card";
import { PLAN_CARDS } from "@/modules/commercial/content/plans";
import { PRICING_COPY, PRICING_IS_PLACEHOLDER } from "@/modules/commercial/content/pricing";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.plans,
  title: "Planes y precios",
  description:
    "Planes Base y Premium de SmartProp, con el precio del abono y del setup contratando en la llamada o sin llamada. Pro y Full, próximamente.",
});

export default function PlansPage() {
  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">Elegí tu plan</h1>
        <p className="max-w-2xl text-muted-foreground">{PRICING_COPY.intro}</p>
      </header>

      {PRICING_IS_PLACEHOLDER ? (
        <Alert variant="warning">{PRICING_COPY.placeholderNotice}</Alert>
      ) : null}

      <section aria-label="Planes" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PLAN_CARDS.map((plan) => (
          <PlanCard key={plan.slug} plan={plan} />
        ))}
      </section>

      <p className="text-sm text-muted-foreground">{PRICING_COPY.discountRule}</p>
    </div>
  );
}
