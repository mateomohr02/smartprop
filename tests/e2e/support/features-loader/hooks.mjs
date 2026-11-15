// Enlazador de modulos SOLO para la segunda API de la corrida E2E (`api-features`, puerto 4101).
//
// Hasta M8 (`Subscription`/`TenantFeature`) la API falla cerrado: `denyAllSiteFeatures` no devuelve ninguna feature y
// el sitio solo tiene el idioma principal (ver `apps/api/src/modules/public-site/public-site.config.ts`); y
// `denyAllFeatureGate` (`shared/middlewares/validateSubscription.ts`) deja cerradas las rutas del panel con
// `requireFeature` (metricas segmentadas, embudo, demanda completa; M6). Para probar de punta a punta el segundo idioma
// (E2E-09, FUN-07), las secciones por plan (RF-19) y las metricas por plan (E2E-07) sin tocar el codigo de la app, esta
// API corre el MISMO `dist/server.js` pero con las dos fuentes reemplazadas por otras que leen un archivo JSON
// (`<E2E_FEATURES_FILE>.<tenantId>`: `["i18n", ...]`) en cada consulta. Es el punto de inyeccion que M8 conectara a
// la base: cambia el origen del dato, no el codigo que lo consume.
//
// Si el codigo compilado cambia de forma y un reemplazo no aplica, FALLA (no se degrada a "sin features").
const READ_FEATURES = `(tenantId) => {
        const file = process.env.E2E_FEATURES_FILE;
        if (!file) throw new Error("E2E_FEATURES_FILE no esta definido");
        // Un archivo POR tenant (\`<E2E_FEATURES_FILE>.<tenantId>\`): dos pruebas que cambian los planes de tenants distintos
        // en paralelo no se pisan (un solo mapa compartido se reescribia entero en cada cambio).
        let raw;
        try { raw = __e2eReadFileSync(file + "." + tenantId, "utf8"); }
        catch (error) { if (error && error.code === "ENOENT") return []; throw error; }
        const list = JSON.parse(raw);
        return Array.isArray(list) ? list : [];
    }`;

const REPLACEMENTS = [
  {
    target: "/modules/public-site/public-site.config.js",
    original: "enabledFeatures: () => Promise.resolve([]),",
    replacement: `enabledFeatures: (tenantId) => {
        const read = ${READ_FEATURES};
        try { return Promise.resolve(read(tenantId)); } catch (error) { return Promise.reject(error); }
    },`,
  },
  {
    target: "/shared/middlewares/validateSubscription.js",
    original: "export const denyAllFeatureGate = { isEnabled: () => Promise.resolve(false) };",
    replacement: `export const denyAllFeatureGate = {
    isEnabled: ({ tenantId, feature }) => {
        const read = ${READ_FEATURES};
        try { return Promise.resolve(read(tenantId).includes(feature)); } catch (error) { return Promise.reject(error); }
    },
};`,
  },
];

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  const rule = REPLACEMENTS.find((item) => url.endsWith(item.target));
  if (!rule) return result;
  const source = String(result.source);
  if (!source.includes(rule.original)) {
    throw new Error(
      `features-loader: no se encontro la fuente de features por defecto en ${rule.target}; actualizar tests/e2e/support/features-loader/hooks.mjs`,
    );
  }
  return {
    ...result,
    source:
      `import { readFileSync as __e2eReadFileSync } from "node:fs";\n` +
      source.replace(rule.original, rule.replacement),
  };
}
