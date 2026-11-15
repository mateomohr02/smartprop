/**
 * Transporte del beacon al servidor DEL SITIO (mismo origen: `/api/e`, que firma y reenvia a la API). `sendBeacon`
 * sobrevive al cierre de la pestana; si no existe o lo rechaza se usa `fetch` con `keepalive`. Sin cookies
 * (`credentials: "omit"`) ni storage. Nunca lanza ni espera la respuesta: un fallo se ignora (L05).
 */
export const EVENTS_ENDPOINT = "/api/e";
export const SEARCH_ENDPOINT = "/api/e/s";

export interface TransportEnv {
  sendBeacon?: ((url: string, data: Blob) => boolean) | undefined;
  fetch?: typeof fetch | undefined;
}

function browserEnv(): TransportEnv {
  return {
    sendBeacon:
      typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function"
        ? (url, data) => navigator.sendBeacon(url, data)
        : undefined,
    fetch: typeof fetch === "function" ? fetch : undefined,
  };
}

/** Manda `body` como JSON a `endpoint`. Devuelve `true` si algun medio lo acepto (no si llego). */
export function postJson(
  endpoint: string,
  body: unknown,
  env: TransportEnv = browserEnv(),
): boolean {
  let json: string;
  try {
    json = JSON.stringify(body);
  } catch {
    return false;
  }
  try {
    if (env.sendBeacon?.(endpoint, new Blob([json], { type: "application/json" })) === true) {
      return true;
    }
  } catch {
    // cae al fetch
  }
  try {
    if (env.fetch) {
      void env
        .fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: json,
          keepalive: true,
          credentials: "omit",
        })
        .catch(() => undefined);
      return true;
    }
  } catch {
    // sin medio de envio
  }
  return false;
}

export const sendEvents = (events: unknown[], env?: TransportEnv): boolean =>
  postJson(EVENTS_ENDPOINT, { events }, env);

export const sendSearch = (search: unknown, env?: TransportEnv): boolean =>
  postJson(SEARCH_ENDPOINT, search, env);
