import type { Metadata } from "next";
import { BRAND, COMMERCIAL_PATHS, type CommercialPath } from "../content/site";

/** Origen publico canonico del sitio comercial (incluye el basePath `/smartprop`). */
export const DEFAULT_PUBLIC_URL = "https://smartbusiness.ar/smartprop";

export function publicBaseUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const configured = env.NEXT_PUBLIC_APP_URL?.trim();
  return (configured || DEFAULT_PUBLIC_URL).replace(/\/+$/, "");
}

export function absoluteUrl(
  path: CommercialPath,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return path === COMMERCIAL_PATHS.home ? `${publicBaseUrl(env)}/` : `${publicBaseUrl(env)}${path}`;
}

/** Metadata de una pagina comercial: titulo, descripcion, canonica y Open Graph. Sin imagen: no hay arte definido. */
export function commercialMetadata(input: {
  path: CommercialPath;
  title: string;
  description: string;
  /** La home usa el titulo tal cual, sin el sufijo "| SmartProp". */
  absoluteTitle?: boolean;
}): Metadata {
  const url = absoluteUrl(input.path);
  const fullTitle = input.absoluteTitle ? input.title : `${input.title} | ${BRAND.name}`;
  return {
    title: input.absoluteTitle ? { absolute: input.title } : input.title,
    description: input.description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      locale: "es_AR",
      siteName: BRAND.name,
      title: fullTitle,
      description: input.description,
      url,
    },
    twitter: { card: "summary", title: fullTitle, description: input.description },
  };
}
