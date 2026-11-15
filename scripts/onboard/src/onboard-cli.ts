import { onboardMain } from "./onboard-main.js";

/**
 * `pnpm onboard <slug> ...`. pnpm ejecuta el script dentro del paquete: las rutas relativas se resuelven desde
 * donde se lo invoco (`INIT_CWD`). Un `--` inicial (`pnpm onboard -- <slug>`) se ignora.
 */
const argv = process.argv.slice(2);
if (argv[0] === "--") argv.shift();
const code = await onboardMain(
  argv,
  process.env,
  process.env["INIT_CWD"] ?? process.cwd(),
  (line) => {
    console.warn(line);
  },
);
process.exit(code);
