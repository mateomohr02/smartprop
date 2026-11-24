// Reglas de destino de los comandos de STAGING. Las usan `staging-run.mjs` (JavaScript plano, sin compilar) y
// `src/staging.ts` (via `staging-guard.d.mts`), para que haya UNA sola definicion de que es «el staging».
//
// Nada de lo que reciben se imprime ni se incluye en los mensajes de error: los errores son textos fijos.

/** Proyecto Railway `smartprop-staging` (id no secreto, ver docs/desarrollo/staging.md). */
export const STAGING_RAILWAY_PROJECT_ID = "70dd62b4-3d5b-424b-8779-05a9ee0d9eaf";
export const STAGING_RAILWAY_ENVIRONMENT = "staging";
/** Dominio de los TCP proxy de Railway: el host de la base de staging termina en esto (y no es solo esto). */
export const STAGING_PROXY_SUFFIX = ".proxy.rlwy.net";

const LABEL = "[a-z0-9]([a-z0-9-]*[a-z0-9])?";
const HOST_PATTERN = new RegExp(`^${LABEL}(\\.${LABEL})*$`);
const DATABASE_PATTERN = /^[A-Za-z0-9_-]{1,63}$/;
const PROJECT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `true` solo para `<algo>.proxy.rlwy.net` (con al menos una etiqueta delante y nada despues). */
export function isStagingProxyHost(host) {
  if (typeof host !== "string") return false;
  const lower = host.toLowerCase();
  return (
    lower.length > STAGING_PROXY_SUFFIX.length &&
    lower.endsWith(STAGING_PROXY_SUFFIX) &&
    HOST_PATTERN.test(lower)
  );
}

export function isValidPort(value) {
  const text = String(value);
  if (!/^\d{1,5}$/.test(text)) return false;
  const port = Number(text);
  return port >= 1 && port <= 65535;
}

/** `host:puerto` del proxy -> `{ host, port }`, o `null` si el host no es del proxy de Railway o el puerto no es valido. */
export function parseProxyArg(arg) {
  if (typeof arg !== "string") return null;
  const parts = arg.split(":");
  if (parts.length !== 2) return null;
  const [host, port] = parts;
  if (!isStagingProxyHost(host) || !isValidPort(port)) return null;
  return { host: host.toLowerCase(), port };
}

/**
 * Lista CERRADA de comandos que el runner acepta (y con que argumentos exactos se lanzan con `pnpm`). Nada de lo que
 * llega por la linea de comandos se pasa a otro proceso salvo eligiendo una de estas entradas.
 */
const COMMANDS = new Map([
  ["staging-seed", ["demo", "staging-seed"]],
  ["staging-status", ["demo", "staging-status"]],
  ["staging-set-password", ["demo", "staging-set-password"]],
  ["api db:seed:geo", ["--filter", "@smartprop/api", "run", "db:seed:geo"]],
]);
export const ALLOWED_COMMANDS = Object.freeze([...COMMANDS.keys()]);

/** Argumentos de `pnpm` para el comando pedido, o `null` si no esta en la lista cerrada (sin argumentos extra). */
export function resolveCommand(args) {
  if (!Array.isArray(args) || args.length === 0) return null;
  const found = COMMANDS.get(args.join(" "));
  return found ? [...found] : null;
}

/** Marcador de destino: `<id del proyecto Railway>:<nombre de la base>`. */
export function buildMarker(projectId, database) {
  return `${projectId}:${database}`;
}

/** `STAGING_DB_MARKER` -> `{ projectId, database }`, o `null` si no tiene la forma esperada. */
export function parseMarker(raw) {
  if (typeof raw !== "string") return null;
  const parts = raw.split(":");
  if (parts.length !== 2) return null;
  const [projectId, database] = parts;
  if (!PROJECT_ID_PATTERN.test(projectId) || !DATABASE_PATTERN.test(database)) return null;
  return { projectId, database };
}

/**
 * Valida una URL de Postgres del destino de staging: protocolo `postgres(ql)`, host `*.proxy.rlwy.net`, puerto y nombre
 * de base. Devuelve `{ url, database }` o `null`; nunca lanza ni deja ver la entrada.
 */
export function parseStagingDatabaseUrl(raw) {
  if (typeof raw !== "string") return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") return null;
  if (!isStagingProxyHost(url.hostname) || !isValidPort(url.port)) return null;
  // `pg` lee host/port (y otros) tambien de la query (`?host=...`): con query o fragmento la guarda del
  // host no alcanza, asi que se rechaza la URL entera.
  if (url.search !== "" || url.hash !== "") return null;
  // Sin decodificar: un nombre con `%` o caracteres raros no es el de staging.
  const database = url.pathname.replace(/^\//, "");
  if (!DATABASE_PATTERN.test(database)) return null;
  return { url, database };
}

/**
 * Toma la URL del rol migrator (servicio `release`) y le pone el host y el puerto del proxy. Devuelve
 * `{ url: string, database }`. Falla con un mensaje FIJO (no incluye la entrada) si algo no es valido.
 */
export function withProxyTarget(raw, proxy) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("La URL del migrator que devolvio Railway no es valida.");
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:")
    throw new Error("La URL del migrator que devolvio Railway no es de Postgres.");
  if (!isStagingProxyHost(proxy.host) || !isValidPort(proxy.port))
    throw new Error("El destino del proxy no es un TCP proxy de Railway.");
  url.hostname = proxy.host;
  url.port = proxy.port;
  // Ningun parametro de la URL original llega a `pg` (podria redirigir host o puerto).
  url.search = "";
  url.hash = "";
  const parsed = parseStagingDatabaseUrl(url.toString());
  if (!parsed) throw new Error("La URL del migrator no tiene el nombre de base esperado.");
  return { url: url.toString(), database: parsed.database };
}
