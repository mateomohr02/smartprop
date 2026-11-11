import type { Metadata } from "next";
import { isProductionEnv } from "@/config/indexing";

export function buildRootMetadata(vercelEnv: string | undefined): Metadata {
  return {
    title: { default: "SmartProp", template: "%s | SmartProp" },
    description: "El sitio web y el panel de gestion para tu inmobiliaria.",
    ...(isProductionEnv(vercelEnv) ? {} : { robots: { index: false, follow: false } }),
  };
}
