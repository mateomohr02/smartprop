import { areaOfPath, type Area } from "@/config/routes";

const MAX_LENGTH = 512;
/** Origen ficticio: sirve para detectar rutas que en realidad apuntan a otro origen. */
const PROBE_ORIGIN = "http://internal.invalid";

/**
 * Valida el parametro `next` del login (anti open redirect). Solo acepta rutas internas de las areas
 * protegidas (`/panel/**` o `/admin/**`), sin esquema, sin host, sin barras invertidas ni caracteres de
 * control. Devuelve la ruta normalizada (path + query, sin hash) o `null`. Si se indica `area`, ademas
 * exige que la ruta pertenezca a esa area.
 */
export function sanitizeNext(raw: unknown, area?: Area): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // eslint-disable-next-line no-control-regex -- se rechazan a proposito los caracteres de control
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;

  let url: URL;
  try {
    url = new URL(raw, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;

  const found = areaOfPath(url.pathname);
  if (found === null) return null;
  if (area !== undefined && found !== area) return null;
  return `${url.pathname}${url.search}`;
}
