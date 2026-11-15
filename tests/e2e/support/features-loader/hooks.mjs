// Enlazador de modulos SOLO para la segunda API de la corrida E2E (`api-features`, puerto 4101).
//
// Desde M8-02 la API lee las features de la base (`Subscription.featuresSnapshot` + `TenantFeature`, ver
// `apps/api/src/modules/billing/billing.features.ts`): un tenant sin suscripcion no tiene ninguna. Los tenants del mundo
// E2E no tienen suscripcion, asi que para probar de punta a punta el segundo idioma (E2E-09, FUN-07), las secciones por plan
// (RF-19) y las metricas por plan (E2E-07) esta API corre el MISMO `dist/server.js` pero con el cableado de features
// (`createBillingFeatureWiring`: la compuerta de `requireFeature` y la fuente del sitio) reemplazado por otro que lee un
// archivo JSON (`E2E_FEATURES_FILE`: `{ "<tenantId>": ["i18n", ...] }`) en cada consulta. El reemplazo de M8-06 es sembrar
// suscripciones reales en el mundo E2E y retirar este enlazador.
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
    target: "/modules/billing/billing.features.js",
    original:
      "return { gate: createDbFeatureGate(reader), site: createDbSiteFeatureSource(reader) };",
    replacement: `void reader;
    const read = ${READ_FEATURES};
    return {
        gate: {
            isEnabled: ({ tenantId, feature }) => {
                try { return Promise.resolve(read(tenantId).includes(feature)); } catch (error) { return Promise.reject(error); }
            },
        },
        site: {
            enabledFeatures: (tenantId) => {
                try { return Promise.resolve(read(tenantId)); } catch (error) { return Promise.reject(error); }
            },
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
