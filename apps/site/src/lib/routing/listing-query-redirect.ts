import { LISTING_URL_PARAMS, canonicalListingQuery, LOCALES } from "@smartprop/shared/site";
import { listingsRoute } from "@/lib/routes/site-routes";

/**
 * 301 a la URL canonica del listado (D8: filtros en la URL, indexables y compartibles). Un valor invalido, repetido,
 * fuera de rango o escrito en otra forma (`operacion=VENTA`, `orden=recientes`, `pagina=1`, parametros vacios del
 * formulario) tiene UNA sola URL canonica (`canonicalListingQuery` de shared); aca se detecta que la pedida no lo es.
 *
 * Los parametros que NO son filtros (`utm_*`, `fbclid`, `vista`) no se tocan: se conservan, para no perder la
 * atribucion de una campania (D3/P7). El `canonical` de la pagina los deja afuera.
 */
const KNOWN = new Set<string>(Object.values(LISTING_URL_PARAMS));

const LISTING_ROUTES: ReadonlySet<string> = new Set(LOCALES.map((locale) => listingsRoute(locale)));

/** `true` si el pathname es el del listado en algun idioma (`/propiedades`, `/pt/imoveis`, `/en/properties`). */
export function isListingPathname(pathname: string): boolean {
  const parts = pathname.split("/").filter((part, index) => index > 0 || part !== "");
  const [first, second] = parts;
  if (parts.length === 1) return first !== undefined && LISTING_ROUTES.has(`/${first}`);
  if (parts.length === 2 && first !== undefined && (LOCALES as readonly string[]).includes(first)) {
    return second !== undefined && LISTING_ROUTES.has(`/${second}`);
  }
  return false;
}

/**
 * Nueva query (con `?`, o vacia) si la pedida no es canonica; `null` si ya lo es. Funcion pura.
 */
export function canonicalizeListingSearch(search: string): string | null {
  const incoming = new URLSearchParams(search);
  const amenityParam = LISTING_URL_PARAMS.amenities;
  const repeated = incoming.getAll(amenityParam);
  const mergedAmenities = repeated.length > 1;
  // D32: el formulario manda una casilla por comodidad (`comodidades=a&comodidades=b`); el contrato las espera en UN
  // parametro separado por comas. Se juntan aca (sin JavaScript) y la URL canonica ya las lleva juntas.
  if (mergedAmenities) {
    incoming.set(
      amenityParam,
      repeated
        .flatMap((value) => value.split(","))
        .map((value) => value.trim())
        .filter(Boolean)
        .join(","),
    );
  }
  const canonical = canonicalListingQuery(incoming);
  const wanted = [...new URLSearchParams(canonical).entries()].map(([k, v]) => `${k}=${v}`);
  const given = [...incoming.entries()].filter(([k]) => KNOWN.has(k)).map(([k, v]) => `${k}=${v}`);
  if (
    !mergedAmenities &&
    wanted.length === given.length &&
    wanted.every((pair, i) => pair === given[i])
  ) {
    return null;
  }

  const others = new URLSearchParams();
  for (const [name, value] of incoming.entries()) if (!KNOWN.has(name)) others.append(name, value);
  const text = [canonical, others.toString()].filter(Boolean).join("&");
  return text ? `?${text}` : "";
}
