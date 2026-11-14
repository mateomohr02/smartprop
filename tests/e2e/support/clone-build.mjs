// Copia el build de apps/site a otra carpeta para que cada instancia (A y B) tenga SU PROPIA cache de ISR.
// En produccion cada tenant es un despliegue distinto (con su cache); en la corrida E2E las instancias salen
// del mismo build y compartirian la cache en disco (la pagina de A se serviria en B).
//
// La copia sale SIN lo que un servidor haya escrito en runtime: `next start` guarda en disco las paginas de ISR que
// genera (`server/route-cache/`) y su cache de datos (`cache/`). Si `.next` lo uso antes otra corrida (una instancia, la
// prueba de humo del sitio con OTRO tenant), la copia heredaria paginas de otro tenant y el sitio de B serviria, por
// ejemplo, la home de A. Lo prerenderizado en el BUILD (`server/app/*.html`, `/robots.txt`, `/_not-found`) se conserva.
// Uso: node clone-build.mjs <origen> <destino>
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error("Uso: clone-build.mjs <origen> <destino>");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });

// Cache de datos (`unstable_cache`, fetch) y paginas de ISR escritas en runtime: nacen vacias en cada instancia.
rmSync(join(to, "cache"), { recursive: true, force: true });
rmSync(join(to, "server", "route-cache"), { recursive: true, force: true });
