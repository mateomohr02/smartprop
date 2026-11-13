export interface CanonicalRedirectInput {
  method: string;
  /** Host tal como lo pidio el visitante (puede traer puerto). */
  host: string;
  pathname: string;
  /** Con `?` inicial o vacio. */
  search: string;
  /** Origen canonico (`https://dominio`) solo en produccion; `null` = no se redirige (vista previa, local). */
  canonicalOrigin: string | null;
}

export interface CanonicalRedirect {
  location: string;
  status: 301 | 308;
}

/**
 * Rutas que NO se redirigen al dominio canonico. `/api/revalidate` es de maquina a maquina (el worker la llama
 * por el dominio del tenant, y un 301 de un POST se perderia); se protege con su propio secreto.
 */
function skipsCanonicalRedirect(pathname: string): boolean {
  return pathname === "/api/revalidate";
}

function hostWithoutDefaultPort(host: string): string {
  return host.toLowerCase().replace(/:(80|443)$/, "");
}

/** Origen canonico con la ruta y query pedidas. Asignar `pathname` no puede cambiar el host (`//otro.com`). */
function canonicalLocation(origin: string, pathname: string, search: string): string {
  const url = new URL(origin);
  url.pathname = pathname;
  url.search = search;
  return url.toString();
}

/**
 * 301 al dominio canonico (D1.2). Solo en produccion (`canonicalOrigin` no nulo): cualquier host distinto del
 * canonico (`*.vercel.app`, variante www/no-www) va al canonico conservando ruta y query. Un metodo distinto
 * de GET/HEAD usa 308 para no convertir un POST en GET. El destino sale siempre del entorno del servidor,
 * nunca del request: no hay redireccion abierta. Funcion pura (no consulta la API).
 */
export function decideCanonicalRedirect(input: CanonicalRedirectInput): CanonicalRedirect | null {
  const { canonicalOrigin, pathname, search } = input;
  if (!canonicalOrigin || skipsCanonicalRedirect(pathname)) return null;
  const canonicalHost = new URL(canonicalOrigin).host.toLowerCase();
  if (hostWithoutDefaultPort(input.host) === canonicalHost) return null;
  const safeMethod = input.method === "GET" || input.method === "HEAD";
  return {
    location: canonicalLocation(canonicalOrigin, pathname, search),
    status: safeMethod ? 301 : 308,
  };
}
