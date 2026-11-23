import type { PublicListingDetailDto } from "@smartprop/shared/site";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  AreaIcon,
  BathIcon,
  BedIcon,
  CalendarIcon,
  RoomsIcon,
  SparkIcon,
} from "@/modules/ui/icons";

type FactKey = "coveredM2" | "totalM2" | "bedrooms" | "rooms" | "bathrooms";
const FACTS: ReadonlyArray<{ key: FactKey; unit: "m2" | "count"; icon: ReactNode }> = [
  { key: "coveredM2", unit: "m2", icon: <AreaIcon /> },
  { key: "totalM2", unit: "m2", icon: <AreaIcon /> },
  { key: "bedrooms", unit: "count", icon: <BedIcon /> },
  { key: "rooms", unit: "count", icon: <RoomsIcon /> },
  { key: "bathrooms", unit: "count", icon: <BathIcon /> },
];

/**
 * Caracteristicas del inmueble en una lista de definiciones (`dl`): superficie, ambientes, antiguedad y estado.
 * Solo muestra lo que la publicacion tiene cargado (un `null` no se dibuja).
 */
export function PropertyFacts({ listing }: { listing: PublicListingDetailDto }) {
  const t = useTranslations("property");
  const rows: Array<{ label: string; value: string; icon: ReactNode }> = [];
  for (const { key, unit, icon } of FACTS) {
    const value = listing[key];
    if (value === null || value === 0) continue;
    rows.push({
      label: t(key),
      value: unit === "m2" ? `${String(value)} m²` : String(value),
      icon,
    });
  }
  if (listing.ageYears !== null) {
    rows.push({
      label: t("age"),
      value: t("ageValue", { count: listing.ageYears }),
      icon: <CalendarIcon />,
    });
  }
  if (listing.condition) {
    rows.push({
      label: t("condition"),
      value: t(`conditions.${listing.condition}`),
      icon: <SparkIcon />,
    });
  }
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="facts-title">
      <h2 id="facts-title" className="text-2xl font-bold">
        {t("facts")}
      </h2>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {rows.map((row) => (
          <div
            key={row.label}
            className="border-line bg-background relative rounded-xl border py-3 pr-3 pl-16 sm:py-4"
          >
            <dt className="text-muted text-sm">
              <span className="bg-primary-soft text-primary absolute top-1/2 left-3 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full">
                {row.icon}
              </span>
              {row.label}
            </dt>
            <dd className="sp-num font-bold">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
