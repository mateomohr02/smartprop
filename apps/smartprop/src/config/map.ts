/**
 * Configuracion de teselas del mapa del panel (valores PUBLICOS, de lectura en runtime en el servidor). Misma
 * convencion que `apps/site`: `MAP_TILES_ORIGIN` (`https://host`, el mismo que usa la CSP), `MAP_TILES_PATH` (por
 * defecto `/{z}/{x}/{y}.png`) y `MAP_TILES_ATTRIBUTION` (por defecto la de OpenStreetMap). Falla cerrado: un valor
 * invalido se trata como "sin proveedor configurado".
 */
export interface MapConfig {
  /** Plantilla de teselas lista para Leaflet (`https://host/{z}/{x}/{y}.png`). */
  tileUrl: string;
  /** Origen de las teselas (para la CSP `img-src`). */
  origin: string;
  /** Atribucion del proveedor en texto plano. */
  attribution: string;
}

type Source = Record<string, string | undefined>;

/** Host apto para la CSP: evita que `;`, `,` o `*` en el host agreguen directivas. */
export function isSafeHost(host: string): boolean {
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host);
}

function isTilePath(path: string): boolean {
  return (
    path.startsWith("/") &&
    !/[\s<>"'`\\]/.test(path) &&
    ["{z}", "{x}", "{y}"].every((placeholder) => path.includes(placeholder))
  );
}

export function parseMapEnv(source: Source): MapConfig | null {
  const rawOrigin = source.MAP_TILES_ORIGIN?.trim();
  if (!rawOrigin) return null;
  try {
    const url = new URL(rawOrigin);
    const path = source.MAP_TILES_PATH?.trim() || "/{z}/{x}/{y}.png";
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !isSafeHost(url.host) ||
      !isTilePath(path)
    ) {
      return null;
    }
    return {
      tileUrl: `${url.origin}${path}`,
      origin: url.origin,
      attribution: (source.MAP_TILES_ATTRIBUTION?.trim() || "© OpenStreetMap contributors").slice(
        0,
        200,
      ),
    };
  } catch {
    return null;
  }
}

/** Solo servidor (lee `process.env` en cada request). */
export function getMapConfig(source: Source = process.env): MapConfig | null {
  return parseMapEnv(source);
}
