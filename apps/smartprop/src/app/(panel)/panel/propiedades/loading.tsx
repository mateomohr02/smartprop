import { MESSAGES } from "@/modules/property/messages";

/** Estado "cargando" de P2: esqueleto de la tabla, anunciado una sola vez. */
export default function PropertiesLoading() {
  return (
    <section aria-busy="true" className="space-y-4">
      <p role="status" className="sr-only">
        {MESSAGES.list.loading}
      </p>
      <div className="h-8 w-48 animate-pulse rounded bg-muted" />
      <div className="h-24 animate-pulse rounded bg-muted" />
      <div className="space-y-2">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="h-14 animate-pulse rounded bg-muted" />
        ))}
      </div>
    </section>
  );
}
