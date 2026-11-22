import "server-only";
import {
  BeaconBatchSchema,
  IngestRequestSchema,
  PublicSearchEventSchema,
} from "@smartprop/shared/metrics";
import {
  resolveClientIp,
  resolveGeo,
  resolveUserAgent,
  type VisitorConfig,
} from "@/lib/visitor/request-info";
import { isSameOriginRequest, readBodyText } from "@/lib/visitor/same-origin";

/** 20 eventos de unos 300 bytes: un lote real pesa menos de 8 KiB. */
const MAX_BODY_BYTES = 16 * 1024;

export interface BeaconHandlerDeps {
  /**
   * Solo produccion y fuera del modo borrador (L05): una vista previa, un entorno de desarrollo o el modo
   * borrador descartan el evento (204) sin llamar a la API.
   */
  enabled: () => boolean | Promise<boolean>;
  visitor: () => VisitorConfig;
  /**
   * IP de reemplazo cuando el request no trae la cabecera de la plataforma. Solo el modo local de metricas (demo) la
   * da: un navegador contra el sitio directo no pasa por ningun proxy. En produccion es `undefined` y sin IP se descarta.
   */
  fallbackClientIp?: () => string | undefined;
  /** Envio firmado a la API (`apiSend`). */
  send: (
    path: string,
    options: {
      method: "POST";
      body: unknown;
      visitor: { clientIp: string; userAgent?: string | undefined };
    },
  ) => Promise<unknown>;
  /** Trabajo que sigue DESPUES de responder (`after` de Next): el sitio nunca espera a la API (L05). */
  defer: (task: () => Promise<unknown>) => void;
}

/**
 * Siempre 204, valido o no, descartado o no: el navegador no espera nada y un bot no aprende que filtro lo
 * freno (como la API). Sin cuerpo, sin `Set-Cookie`.
 */
function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/** Lee y valida un cuerpo JSON con el tope de bytes; `undefined` si no hay nada que reenviar. */
async function readJson(request: Request): Promise<unknown> {
  const text = await readBodyText(request, MAX_BODY_BYTES);
  if (text === null) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function forward(
  deps: BeaconHandlerDeps,
  path: string,
  body: unknown,
  visitor: { clientIp: string; userAgent?: string },
): void {
  deps.defer(async () => {
    try {
      await deps.send(path, { method: "POST", body, visitor });
    } catch {
      // Mejor esfuerzo (L05): si la API no responde el evento se pierde y la pagina no se entera.
    }
  });
}

/**
 * `POST /api/e` (L05): recibe el lote del navegador (`BeaconBatch`, hasta 20 eventos), lo valida con el schema
 * compartido y reenvia `IngestRequest` firmado a `POST /public/events`.
 *
 * El navegador NUNCA aporta el user-agent, la IP, el pais ni el tenant: salen del request real (`request-info.ts`)
 * y del entorno del servidor. Con esos datos la API arma el hash diario del visitante y aplica `isbot`; si el
 * navegador pudiera declararlos, un visitante falsearia su hash o esquivaria el filtro de bots.
 */
export async function handleBeacon(request: Request, deps: BeaconHandlerDeps): Promise<Response> {
  if (!(await deps.enabled()) || !isSameOriginRequest(request)) return noContent();

  const parsed = BeaconBatchSchema.safeParse(await readJson(request));
  if (!parsed.success) return noContent();

  const clientIp =
    resolveClientIp(request.headers, deps.visitor()) ?? deps.fallbackClientIp?.() ?? null;
  const userAgent = resolveUserAgent(request.headers);
  if (clientIp === null || userAgent === null) return noContent();

  const body = IngestRequestSchema.safeParse({
    events: parsed.data.events,
    context: { userAgent, ...resolveGeo(request.headers) },
  });
  if (!body.success) return noContent();

  forward(deps, "/public/events", body.data, { clientIp });
  return noContent();
}

/**
 * `POST /api/e/s`: la busqueda del listado (filtros como slugs, precios en unidad minima y cantidad de
 * resultados; sin texto libre) hacia `POST /public/searches`. Esta ruta lleva IP y user-agent en cabeceras
 * firmadas (la API los exige ahi) y tambien salen del request real.
 */
export async function handleSearchBeacon(
  request: Request,
  deps: BeaconHandlerDeps,
): Promise<Response> {
  if (!(await deps.enabled()) || !isSameOriginRequest(request)) return noContent();

  const parsed = PublicSearchEventSchema.safeParse(await readJson(request));
  if (!parsed.success) return noContent();

  const clientIp =
    resolveClientIp(request.headers, deps.visitor()) ?? deps.fallbackClientIp?.() ?? null;
  const userAgent = resolveUserAgent(request.headers);
  if (clientIp === null || userAgent === null) return noContent();

  forward(deps, "/public/searches", parsed.data, { clientIp, userAgent });
  return noContent();
}
