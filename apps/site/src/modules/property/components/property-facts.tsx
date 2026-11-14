import type { PublicListingDetailDto } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";

type FactKey = "coveredM2" | "totalM2" | "bedrooms" | "rooms" | "bathrooms";
const FACTS: ReadonlyArray<{ key: FactKey; unit: "m2" | "count" }> = [
  { key: "coveredM2", unit: "m2" },
  { key: "totalM2", unit: "m2" },
  { key: "bedrooms", unit: "count" },
  { key: "rooms", unit: "count" },
  { key: "bathrooms", unit: "count" },
];

/**
 * Caracteristicas del inmueble en una lista de definiciones (`dl`): superficie, ambientes, antiguedad y estado.
 * Solo muestra lo que la publicacion tiene cargado (un `null` no se dibuja).
 */
export function PropertyFacts({ listing }: { listing: PublicListingDetailDto }) {
  const t = useTranslations("property");
  const rows: Array<{ label: string; value: string }> = [];
  for (const { key, unit } of FACTS) {
    const value = listing[key];
    if (value === null || value === 0) continue;
    rows.push({ label: t(key), value: unit === "m2" ? `${String(value)} m²` : String(value) });
  }
  if (listing.ageYears !== null) {
    rows.push({ label: t("age"), value: t("ageValue", { count: listing.ageYears }) });
  }
  if (listing.condition) {
    rows.push({ label: t("condition"), value: t(`conditions.${listing.condition}`) });
  }
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="facts-title">
      <h2 id="facts-title" className="text-xl font-semibold">
        {t("facts")}
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {rows.map((row) => (
          <div key={row.label} className="bg-surface text-foreground rounded-md p-3">
            <dt className="text-sm">{row.label}</dt>
            <dd className="text-lg font-semibold">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
