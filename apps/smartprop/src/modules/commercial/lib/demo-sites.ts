import { DEMO_SITES, type DemoEnvKey, type DemoSiteConfig } from "../content/demos";

export interface DemoSite extends DemoSiteConfig {
  /** URL validada del sitio de demo; `null` si falta o no es valida (la card muestra «Próximamente»). */
  url: string | null;
}

type DemoEnvSource = Partial<Record<DemoEnvKey | "NODE_ENV", string | undefined>>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Valida la URL de un sitio de demo. Solo `https:`; `http:` unicamente hacia localhost o 127.0.0.1 y nunca en
 * produccion. Sin credenciales embebidas. Devuelve la URL normalizada o `null` (nada de `javascript:`, `data:`, etc.).
 */
export function parseDemoUrl(raw: string | undefined, isProduction: boolean): string | null {
  const value = raw?.trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && !isProduction && LOCAL_HOSTS.has(url.hostname)) return url.href;
  return null;
}

/**
 * Las tres demos con su URL. Next solo inlinea `process.env.NEXT_PUBLIC_*` con acceso literal, por eso el valor por
 * defecto lista cada variable; las pruebas pasan su propio objeto.
 */
export function getDemoSites(
  source: DemoEnvSource = {
    NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: process.env.NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC,
    NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: process.env.NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL,
    NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL: process.env.NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL,
    NODE_ENV: process.env.NODE_ENV,
  },
): DemoSite[] {
  const isProduction = source.NODE_ENV === "production";
  return DEMO_SITES.map((site) => ({
    ...site,
    url: parseDemoUrl(source[site.envKey], isProduction),
  }));
}
