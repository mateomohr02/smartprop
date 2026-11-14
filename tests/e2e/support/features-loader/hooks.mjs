// Enlazador de modulos SOLO para la segunda API de la corrida E2E (`api-features`, puerto 4101).
//
// Hasta M8 (`Subscription`/`TenantFeature`) la API falla cerrado: `denyAllSiteFeatures` no devuelve ninguna feature y
// el sitio solo tiene el idioma principal (ver `apps/api/src/modules/public-site/public-site.config.ts`). Para
// probar de punta a punta el segundo idioma (E2E-09, FUN-07) y las secciones por plan (RF-19) sin tocar el codigo
// de la app, esta API corre el MISMO `dist/server.js` pero con la fuente de features reemplazada por una que lee
// un archivo JSON (`E2E_FEATURES_FILE`: `{ "<tenantId>": ["i18n", ...] }`) en cada consulta. Es el punto de
// inyeccion que M8 conectara a la base: cambia el origen del dato, no el codigo que lo consume.
//
// Si el codigo compilado cambia de forma y el reemplazo no aplica, FALLA (no se degrada a "sin features").
const TARGET = "/modules/public-site/public-site.config.js";
const ORIGINAL = "enabledFeatures: () => Promise.resolve([]),";
const REPLACEMENT = `enabledFeatures: (tenantId) => {
        const file = process.env.E2E_FEATURES_FILE;
        if (!file) return Promise.reject(new Error("E2E_FEATURES_FILE no esta definido"));
        const all = JSON.parse(__e2eReadFileSync(file, "utf8"));
        return Promise.resolve(Array.isArray(all[tenantId]) ? all[tenantId] : []);
    },`;

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.endsWith(TARGET)) return result;
  const source = String(result.source);
  if (!source.includes(ORIGINAL)) {
    throw new Error(
      `features-loader: no se encontro la fuente de features por defecto en ${TARGET}; actualizar tests/e2e/support/features-loader/hooks.mjs`,
    );
  }
  return {
    ...result,
    source:
      `import { readFileSync as __e2eReadFileSync } from "node:fs";\n` +
      source.replace(ORIGINAL, REPLACEMENT),
  };
}
