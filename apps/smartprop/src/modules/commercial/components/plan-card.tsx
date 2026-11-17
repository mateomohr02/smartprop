import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
    <dl className="text-sm">
      <div className="pb-5">
        <dt className="text-muted-foreground">Abono mensual</dt>
        <dd
          className="num mt-1 text-4xl font-semibold leading-none"
          data-testid={`price-${slug}-monthly`}
        >
          {formatArs(prices.monthly)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t border-border py-3">
        <dt className="text-muted-foreground">Setup contratando en la llamada</dt>
        <dd className="num shrink-0 font-medium" data-testid={`price-${slug}-setup-call`}>
          {formatArs(prices.setupInCall)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t border-border py-3">
        <dt className="text-muted-foreground">Setup sin llamada</dt>
        <dd className="num shrink-0 font-medium" data-testid={`price-${slug}-setup-nocall`}>
          {formatArs(prices.setupOutOfCall)}
        </dd>
      </div>
    </dl>
  );
}

function Tick() {
  return (
    <svg
      viewBox="0 0 20 20"
      width="18"
      height="18"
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

export function PlanCard({ plan }: { plan: PlanCardData }) {
  const titleId = `plan-${plan.slug}-title`;
  return (
    <article
      aria-labelledby={titleId}
      data-plan={plan.slug}
      className={cn(
        "flex min-w-0 flex-col gap-6 rounded-lg border p-6 sm:p-8",
        plan.sellable ? "border-border bg-surface" : "border-dashed border-input bg-transparent",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id={titleId} className="text-2xl font-semibold">
          {plan.name}
        </h3>
        {plan.sellable ? null : <Badge tone="muted">Próximamente</Badge>}
      </div>

      {plan.sellable ? <SellablePrices slug={plan.slug as SellablePlanSlug} /> : null}

      <ul className="space-y-2.5 text-[0.9375rem]">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-3">
            {plan.sellable ? (
              <Tick />
            ) : (
              <span
                aria-hidden="true"
                className="mt-2.5 h-0.5 w-3 shrink-0 rounded-full bg-muted-foreground"
              />
            )}
            <span className={plan.sellable ? undefined : "text-muted-foreground"}>{feature}</span>
          </li>
        ))}
      </ul>

      {plan.sellable ? (
        <Link
          href={COMMERCIAL_PATHS.contact}
          className={cn(
            buttonVariants({ variant: "outline" }),
            "mt-auto w-full whitespace-normal text-center",
          )}
        >
          Pedí una demo del plan {plan.name}
        </Link>
      ) : null}
    </article>
  );
}
