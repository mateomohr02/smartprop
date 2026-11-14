// Copia el build de apps/site a otra carpeta para que la instancia del tenant B tenga SU PROPIA cache de ISR.
// En produccion cada tenant es un despliegue distinto (con su cache); en la corrida E2E las dos instancias salen
// del mismo build y compartirian `.next/server/app` (la pagina de A se serviria en B).
// Uso: node clone-build.mjs <origen> <destino>
import { cpSync, rmSync } from "node:fs";

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error("Uso: clone-build.mjs <origen> <destino>");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
