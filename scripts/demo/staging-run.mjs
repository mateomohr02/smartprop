// Corre un comando de la demo (o un script de la API) contra STAGING por el TCP proxy temporal de Postgres.
//
//   node scripts/demo/staging-run.mjs <host:puerto-del-proxy> staging-status
//   node scripts/demo/staging-run.mjs <host:puerto-del-proxy> staging-seed
//   node scripts/demo/staging-run.mjs <host:puerto-del-proxy> staging-set-password
//   node scripts/demo/staging-run.mjs <host:puerto-del-proxy> api db:seed:geo
//
// Usa la CLI de Railway (sesion ya iniciada): la URL del rol migrator sale del servicio `release` (con el host del proxy)
// y la clave de cifrado y Cloudinary, del servicio `web`. Las direcciones reales van por entorno
// (DEMO_SUPERADMIN_EMAIL y DEMO_SMARTPROP_OWNER_EMAIL), no se commitean. No imprime ningun valor.
//
// Guardas (staging-guard.mjs): el host del proxy tiene que terminar en `.proxy.rlwy.net`; el comando tiene que estar en
// una lista cerrada (los argumentos nunca se arman con texto libre); y el runner pasa `STAGING_DB_MARKER`
// (`<proyecto>:<base>`) para que el comando compruebe, ya conectado, que es la base de staging.
// Borrar el proxy al terminar (docs/desarrollo/staging.md).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_COMMANDS,
  STAGING_RAILWAY_ENVIRONMENT,
  STAGING_RAILWAY_PROJECT_ID,
  buildMarker,
  parseProxyArg,
  resolveCommand,
  withProxyTarget,
} from "./staging-guard.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HERE = fileURLToPath(new URL("./", import.meta.url));
const PROJECT = [
  "--project",
  STAGING_RAILWAY_PROJECT_ID,
  "--environment",
  STAGING_RAILWAY_ENVIRONMENT,
];

/**
 * Lanza la CLI de Railway SIN shell. En Windows, si `railway` es un atajo `.cmd` (instalacion con npm), Node no puede
 * lanzarlo sin shell (EINVAL/ENOENT): solo entonces se reintenta con shell, y es seguro porque todos los argumentos son
 * constantes de este archivo o de la lista cerrada (nada viene de texto libre; la URL y el marcador viajan por entorno).
 */
function runRailway(args, options) {
  const first = spawnSync("railway", args, { ...options, shell: false });
  const code = first.error && "code" in first.error ? first.error.code : undefined;
  if (process.platform === "win32" && (code === "EINVAL" || code === "ENOENT")) {
    return spawnSync("railway", args, { ...options, shell: true });
  }
  return first;
}

const [proxyArg, ...args] = process.argv.slice(2);
const proxy = parseProxyArg(proxyArg);
const pnpmArgs = resolveCommand(args);
if (!proxy) {
  console.error(
    "El destino tiene que ser <host:puerto> de un TCP proxy de Railway (el host termina en .proxy.rlwy.net).",
  );
  process.exit(2);
}
if (!pnpmArgs) {
  console.error(`Comando no permitido. Solo: ${ALLOWED_COMMANDS.join(" | ")}`);
  process.exit(2);
}

const got = runRailway(
  ["run", ...PROJECT, "--service", "release", "--", "node", "staging-print-migrator-url.mjs"],
  { encoding: "utf8", cwd: HERE },
);
const raw = (got.stdout ?? "").trim();
if (!raw) {
  console.error(
    "No se pudo leer la URL del migrator (Railway CLI sin sesion o servicio sin la variable).",
  );
  process.exit(1);
}
let target;
try {
  target = withProxyTarget(raw, proxy);
} catch (error) {
  // Mensaje fijo de la guarda: nunca incluye la URL ni sus partes.
  console.error(error instanceof Error ? error.message : "La URL del migrator no es valida.");
  process.exit(1);
}

const result = runRailway(["run", ...PROJECT, "--service", "web", "--", "pnpm", ...pnpmArgs], {
  cwd: REPO,
  stdio: "inherit",
  env: {
    ...process.env,
    DEMO_TARGET: "staging",
    STAGING_DATABASE_URL: target.url,
    MIGRATOR_DATABASE_URL: target.url,
    STAGING_DB_MARKER: buildMarker(STAGING_RAILWAY_PROJECT_ID, target.database),
  },
});
process.exit(result.status ?? 1);
