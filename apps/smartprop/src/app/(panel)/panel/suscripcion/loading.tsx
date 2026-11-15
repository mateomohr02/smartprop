import { MESSAGES } from "@/modules/billing/messages";

/** Estado "cargando" de P8: esqueleto anunciado una sola vez. */
export default function SubscriptionLoading() {
  return (
    <section aria-busy="true" className="space-y-4">
      <p role="status" className="sr-only">
        {MESSAGES.loading}
      </p>
      <div className="h-8 w-48 animate-pulse rounded bg-muted" />
      <div className="h-40 animate-pulse rounded bg-muted" />
      <div className="h-32 animate-pulse rounded bg-muted" />
    </section>
  );
}
