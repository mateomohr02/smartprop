import { MESSAGES } from "../messages";

/** Estado "cargando" de P1 y P6: esqueleto anunciado una sola vez. */
export function MetricsLoading() {
  return (
    <section aria-busy="true" className="space-y-4">
      <p role="status" className="sr-only">
        {MESSAGES.shared.loading}
      </p>
      <div className="h-8 w-40 animate-pulse rounded bg-muted" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((card) => (
          <div key={card} className="h-24 animate-pulse rounded bg-muted" />
        ))}
      </div>
      <div className="h-48 animate-pulse rounded bg-muted" />
    </section>
  );
}
