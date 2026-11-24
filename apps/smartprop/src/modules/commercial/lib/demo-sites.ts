import { DEMO_SITES, type DemoEnvKey, type DemoSiteConfig } from "../content/demos";

export interface DemoSite extends DemoSiteConfig {
  /** URL validada del sitio de demo; `null` si falta o no es valida (la card muestra «Próximamente»). */
  url: string | null;
}

type DemoEnvSource = Partial<
  Record<DemoEnvKey | "NODE_ENV" | "NEXT_PUBLIC_APP_URL", string | undefined>
>;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** `localhost`, `127.0.0.1` o un subdominio de `.localhost` (RFC 6761: siempre resuelve a loopback). */
function isLoopbackHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith(".localhost");
}

/**
 * Despliegue local: la propia app se sirve en un host de loopback (la demo local corre `next start`, o sea
 * `NODE_ENV=production`, en `http://*.localhost`). En un despliegue real la app nunca esta en loopback.
 */
function isLocalDeployment(appUrl: string | undefined): boolean {
  if (!appUrl) return false;
  try {
    return isLoopbackHost(new URL(appUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Valida la URL de un sitio de demo. Solo `https:`; `http:` unicamente hacia un host de loopback y nunca en un
 * despliegue real. Sin credenciales embebidas. Devuelve la URL normalizada o `null` (nada de `javascript:`, etc.).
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
  if (url.protocol === "http:" && !isProduction && isLoopbackHost(url.hostname)) return url.href;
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
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  },
): DemoSite[] {
  const isProduction =
    source.NODE_ENV === "production" && !isLocalDeployment(source.NEXT_PUBLIC_APP_URL);
  return DEMO_SITES.map((site) => ({
    ...site,
    url: parseDemoUrl(source[site.envKey], isProduction),
  }));
}
