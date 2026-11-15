import type { FeatureKey } from "@smartprop/shared";
import { FEATURE_LABELS } from "../messages";

/** Lista de funcionalidades de un plan (solo las que son clave de plan; lo basico esta en todos). */
export function PlanFeatures({ features }: { features: readonly FeatureKey[] }) {
  if (features.length === 0) return null;
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {features.map((feature) => (
        <li key={feature}>{FEATURE_LABELS[feature]}</li>
      ))}
    </ul>
  );
}
