import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { COMMERCIAL_PATHS } from "../content/site";
import type { PlanCard as PlanCardData } from "../content/plans";
import {
  PRICING,
  formatArs,
  type SellablePlanPricing,
  type SellablePlanSlug,
} from "../content/pricing";

/** Plan a la venta: abono y los dos precios de setup (D14: ambos publicados). */
function SellablePrices({ slug }: { slug: SellablePlanSlug }) {
  const prices = PRICING[slug] as SellablePlanPricing;
  return (
    <dl className="space-y-2 text-sm">
      <div>
        <dt className="text-muted-foreground">Abono mensual</dt>
        <dd className="text-xl font-semibold" data-testid={`price-${slug}-monthly`}>
          {formatArs(prices.monthly)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Setup contratando en la llamada</dt>
        <dd className="font-medium" data-testid={`price-${slug}-setup-call`}>
          {formatArs(prices.setupInCall)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Setup sin llamada</dt>
        <dd className="font-medium" data-testid={`price-${slug}-setup-nocall`}>
          {formatArs(prices.setupOutOfCall)}
        </dd>
      </div>
    </dl>
  );
}

export function PlanCard({ plan }: { plan: PlanCardData }) {
  const titleId = `plan-${plan.slug}-title`;
  const highlighted = plan.slug === "premium";
  return (
    <article
      aria-labelledby={titleId}
      data-plan={plan.slug}
      className={`flex min-w-0 flex-col gap-4 rounded-lg border p-5 ${
        plan.sellable
          ? highlighted
            ? "border-primary bg-surface"
            : "border-border bg-surface"
          : "border-border bg-muted"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={titleId} className="text-xl font-semibold">
          {plan.name}
        </h3>
        {plan.sellable ? null : <Badge tone="muted">Próximamente</Badge>}
      </div>

      {plan.sellable ? <SellablePrices slug={plan.slug as SellablePlanSlug} /> : null}

      <ul className="list-disc space-y-1 pl-5 text-sm">
        {plan.features.map((feature) => (
          <li key={feature}>{feature}</li>
        ))}
      </ul>

      {plan.sellable ? (
        <Link
          href={COMMERCIAL_PATHS.contact}
          className="mt-auto inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          Pedí una demo del plan {plan.name}
        </Link>
      ) : null}
    </article>
  );
}
