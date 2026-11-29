// Punto de entrada de `pnpm demo:gestion`. Fija ANTES de cargar nada el entorno propio de esta demo (otra base de puertos, otro
// proyecto de Compose y otra carpeta de estado) para que no pise ni comparta nada con `pnpm demo`, el Compose de pruebas ni
// otros contenedores de esta PC. `config.ts` lee estas variables al importarse, por eso el resto se carga con `import()`.
process.env["DEMO_PORT_BASE"] = process.env["DEMO_GESTION_PORT_BASE"] ?? "7400";
process.env["DEMO_COMPOSE_PROJECT"] = "smartprop-demo-gestion";
process.env["DEMO_STATE_DIR"] = ".state-gestion";

const { gestionMain } = await import("./gestion-main.js");
process.exitCode = await gestionMain(process.argv.slice(2).filter((a) => a !== "--"));
