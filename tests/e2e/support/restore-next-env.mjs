// `next build` reescribe `apps/site/next-env.d.ts` con la carpeta de salida (`distDir`). El build de produccion propio de
// Omega sale en `.next-f` (NEXT_DIST_DIR), asi que el archivo versionado quedaria apuntando a `.next-f/types`, que no existe
// en otra maquina ni en la compilacion normal. Se vuelve a `.next` apenas termina el build.
// Uso: node restore-next-env.mjs <ruta de next-env.d.ts> <carpeta de salida usada>
import { readFileSync, writeFileSync } from "node:fs";

const [file, dist] = process.argv.slice(2);
if (!file || !dist) throw new Error("Uso: restore-next-env.mjs <next-env.d.ts> <distDir>");
const text = readFileSync(file, "utf8");
const restored = text.split(`${dist}/`).join(".next/");
if (restored !== text) writeFileSync(file, restored);
