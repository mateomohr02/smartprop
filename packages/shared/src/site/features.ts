import type { FeatureKey } from "../enums/feature-key.enum.js";

/** Features habilitadas de un tenant (`featuresSnapshot` + add-ons): un `Set` o un array. */
export type FeatureSet = ReadonlySet<FeatureKey> | readonly FeatureKey[];

export function hasFeature(features: FeatureSet, key: FeatureKey): boolean {
  return "has" in features ? features.has(key) : features.includes(key);
}
