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
// Borrar el proxy al terminar (docs/desarrollo/staging.md).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
// Ruta relativa a `cwd`: con `shell` en Windows una ruta absoluta con espacios se parte.
const HERE = fileURLToPath(new URL("./", import.meta.url));
const PROJECT = ["--project", "70dd62b4-3d5b-424b-8779-05a9ee0d9eaf", "--environment", "staging"];
const shell = process.platform === "win32";

const [proxy, ...args] = process.argv.slice(2);
if (!proxy || !/^[\w.-]+:\d+$/.test(proxy) || args.length === 0) {
  console.error("Uso: node scripts/demo/staging-run.mjs <host:puerto> <comando...>");
  process.exit(2);
}

const got = spawnSync(
  "railway",
  ["run", ...PROJECT, "--service", "release", "--", "node", "staging-print-migrator-url.mjs"],
  { encoding: "utf8", shell, cwd: HERE },
);
const raw = (got.stdout ?? "").trim();
if (!raw) {
  console.error(
    "No se pudo leer la URL del migrator (Railway CLI sin sesion o servicio sin la variable).",
  );
  process.exit(1);
}
const url = new URL(raw);
const [host, port] = proxy.split(":");
url.hostname = host;
url.port = port;

const command =
  args[0] === "api" ? ["--filter", "@smartprop/api", "run", ...args.slice(1)] : ["demo", ...args];
const result = spawnSync(
  "railway",
  ["run", ...PROJECT, "--service", "web", "--", "pnpm", ...command],
  {
    cwd: REPO,
    stdio: "inherit",
    shell,
    env: {
      ...process.env,
      DEMO_TARGET: "staging",
      STAGING_DATABASE_URL: url.toString(),
      MIGRATOR_DATABASE_URL: url.toString(),
    },
  },
);
process.exit(result.status ?? 1);
