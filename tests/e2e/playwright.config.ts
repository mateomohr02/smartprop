import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import {
  apiBillingEnv,
  apiEnv,
  apiFeaturesEnv,
  HOST,
  PORTS,
  SITE_ENVS,
  smartpropBillingEnv,
  smartpropEnv,
  URLS,
} from "./environment";
import { loadWorld } from "./support/world";
import { findPartitionErrors, listSpecFiles } from "./support/project-partition";
import { DEFAULT_PORT_BASE, PORT_BASE } from "./support/ports";

// Carpeta de build (y de cache de ISR) de cada instancia del sitio. Con una base distinta de la por defecto lleva
// el sufijo de la base: dos corridas simultaneas desde el mismo checkout no comparten `.next-a`, `.next-b` ni `.next-f`.
const dist = (name: string): string =>
  PORT_BASE === DEFAULT_PORT_BASE ? `.next-${name}` : `.next-${name}-${String(PORT_BASE)}`;

/** Carpeta de una app del monorepo (relativa a este archivo: tests/e2e -> ../../apps/<app>). */
const appDir = (name: string): string =>
  fileURLToPath(new URL(`../../apps/${name}`, import.meta.url));

// Especificaciones que ESCRIBEN en el tenant B (alta de barrios de E2E-08; inmuebles y publicaciones propios de
// B para el cruce de L02/L08 y las fotos de M3-07). Corren despues del resto, porque varias pruebas de E2E-04
// comparan la huella global de B antes y despues.
const CATALOG_SPECS =
  /(e2e-08-|e2e-02-(l02|l08|fotos|prototipo|sitio)|e2e-09-i18n-features|e2e-01-l03|e2e-03-l04)[^/\\]*\.spec\.ts$/;

// FUN-11 compara la huella GLOBAL de B (usuarios, invitaciones, auditoria y outbox) antes y despues de su recorrido:
// cualquier escritura de otra prueba en B durante esos segundos la rompe (intermitencia de M4-05: las pruebas del sitio
// siembran publicaciones en B). Corre sola, al final.
const ALONE_SPECS = /e2e-02-fun11[^/\\]*\.spec\.ts$/;

// E2E-07 completo (M6-06) cambia el plan de features de Omega, mueve el reloj del worker 31 dias y deja el resumen diario de
// Omega: ninguna otra prueba puede tocar a Omega mientras corre. Es el ultimo proyecto.
// Los emails de E2E-01 (M5-06) inyectan fallas en el Resend falso y corren el worker sobre TODA la cola de A: mientras otro
// spec cree consultas en A (L03, L04, FUN-04) esa pasada procesa sus trabajos y se come las fallas. Corre solo, antes de `completo`.
const EMAIL_SPECS = /e2e-01-emails-mailpit\.spec\.ts$/;
const COMPLETE_SPECS = /(e2e-07-completo|e2e-01-fun04-dos-tenants)\.spec\.ts$/;

// E2E-10 (blog en el sitio) prende y apaga la feature `blog` de Omega (archivo de features compartido con E2E-09): corre
// despues de todo lo demas, en su propio proyecto, para no pisar a las pruebas que suponen solo `i18n`.
// El recorrido panel -> sitio del blog (QA M7) tambien prende `blog` en Omega: va despues de `blog`, solo.
const BLOGFLOW_SPECS = /e2e-10-flujo-panel-sitio\.spec\.ts$/;
const BLOG_SPECS = /e2e-10-sitio[^/\\]*\.spec\.ts$/;

// E2E-05 y E2E-12 (backoffice, M9-04) publican y revierten la configuracion del sitio de A, dan de alta una inmobiliaria nueva y
// proponen barrios desde A (auditoria y outbox de A): cada uno compara las huellas de A y B, asi que corren al final, UNO DETRAS DE
// OTRO (tres proyectos encadenados), nunca en paralelo entre si.
const BACKOFFICE_EDITOR_SPECS = /e2e-05-backoffice[^/\\]*\.spec\.ts$/;
const BACKOFFICE_ALTA_SPECS = /e2e-12-backoffice-alta[^/\\]*\.spec\.ts$/;
const BACKOFFICE_REVISION_SPECS = /e2e-12-backoffice-revision[^/\\]*\.spec\.ts$/;
const BACKOFFICE_SPECS = [
  BACKOFFICE_EDITOR_SPECS,
  BACKOFFICE_ALTA_SPECS,
  BACKOFFICE_REVISION_SPECS,
];

// E2E-13 (cobros D43): cambia el estado de facturacion de A (suscripcion, cobros, pagos, estado del tenant), mueve el simulador de
// Mercado Pago (global) y usa sus propias instancias de API y panel. Corre despues de TODO lo demas y solo, para no pisar la
// facturacion de A que otras pruebas siembran y comparan.
const COBROS_SPECS = /e2e-13-cobros[^/\\]*\.spec\.ts$/;

// E2E-14 (gestion v1, GM1-06): habilita y apaga la feature `management` de A (filas `TenantFeature`, outbox y auditoria de A). Corre
// al final y solo, despues de cobros (que cambia la facturacion de A), para no pisar a nadie.
const GESTION_SPECS = /e2e-14-gestion-libro\.spec\.ts$/;

// E2E-14b (gestion v1, GM2-10): personas, contratos y documentos con navegador. Tambien habilita `management` en A (y en C, para el 404
// entre inmobiliarias) y lo restaura: corre DESPUES de E2E-14a (que supone A sin la feature al empezar), nunca en paralelo con el.
const GESTION_CONTRATOS_SPECS = /e2e-14-gestion-contratos\.spec\.ts$/;

// E2E-14c (gestion v1, GM3-12): cuotas, ajustes por indice y alertas con navegador. Mueve el reloj del worker meses hacia adelante,
// habilita `management` en A y en C (con otra zona horaria), carga indices globales y deja el resumen diario de A: corre DESPUES de
// E2E-14b (que supone A y C sin la feature al empezar), nunca en paralelo con el.
const GESTION_CUOTAS_SPECS = /e2e-14-gestion-cuotas-ajustes\.spec\.ts$/;

// E2E-14d (gestion v1, GM4-11): cobranzas, recibos con PDF, reversas, cajas y cuentas corrientes con navegador. Habilita `management`
// en A y en C, activa `agentsCanCollect`, mueve el reloj del worker un dia y deja alertas de mora y recibos en A: corre DESPUES de
// E2E-14c, nunca en paralelo con el.
const GESTION_COBROS_SPECS = /e2e-14-gestion-cobros\.spec\.ts$/;

// E2E-14e (gestion v1, GM4-11b): «Anular cuota» por la interfaz. Habilita `management` en A y C con su propia semilla y las restaura:
// corre DESPUES de E2E-14d, nunca en paralelo con el.
const GESTION_ANULAR_SPECS = /e2e-14-gestion-anular-cuota\.spec\.ts$/;

// E2E-14f (gestion v1, GM5-12): gastos, liquidaciones a propietarios, caja completa (traspasos, retiro de honorarios, cobertura) y
// reportes con navegador. Habilita `management` en A y C con su propia semilla y las restaura; manda emails por el worker: corre
// DESPUES de E2E-14e (anular), nunca en paralelo con el.
const GESTION_LIQUIDACIONES_SPECS = /e2e-14-gestion-liquidaciones\.spec\.ts$/;

// E2E-06 (panel de suscripcion, M8-05): carga los planes y siembra la suscripcion PREMIUM de A (con `i18n`, `blog`...) y la borra directo en la
// base. Mientras dura, el sitio de A tiene `/pt` (otras pruebas suponen que A NO lo tiene: E2E-09) y, al borrarla, la compuerta de idiomas
// del sitio tarda hasta 5 s en volver a dar 404. Cambia el estado global de A: corre solo, DESPUES de `chromium`. Su ultima prueba («plan al
// dia») deja a A con Premium y los proyectos siguientes lo suponen (el cotejo del sitio con el prototipo espera «Blog» en el menu de A): por
// eso va antes de `catalogo` y no al final de la cadena.
const SUSCRIPCION_SPECS = /e2e-06-panel-suscripcion\.spec\.ts$/;

// E2E-02 FUN-06 comprueba que, mientras el worker no corre, el sitio SIGUE sirviendo la pagina vieja: cualquier otra prueba que revalide A
// (`invalidateSite`, y su segunda invalidacion 4 s despues) la refresca antes de tiempo. Las demas pruebas de `catalogo` revalidan A todo el
// tiempo, asi que esta corre sola.
const REVALIDACION_SPECS = /e2e-02-sitio-revalidacion\.spec\.ts$/;

// E2E-08 L13 (revision del superadmin) crea barrios pendientes de B y compara el catalogo de B (`catalogFingerprint`) antes y despues de
// cada rama; `e2e-08-publicacion-barrio` tambien da de alta barrios de B. En paralelo, el barrio del otro aparece en la huella de B a mitad
// de la prueba. Corre solo, despues de `catalogo`.
const L13_SPECS = /e2e-08-catalogo-l13\.spec\.ts$/;

// El cotejo de la home de A con el prototipo (S1) espera ver su publicacion destacada, y la home muestra solo las 6 destacadas mas recientes:
// los demas specs del sitio (aislamiento, axe, mobile, privacidad, paginas) siembran destacadas en A todo el tiempo y la sacan de esas 6
// (captura de CI: las 6 de la home eran de otras pruebas). Corre solo, despues de `catalogo-l13`.
const PROTOTIPO_SITIO_SPECS = /e2e-02-sitio-prototipo\.spec\.ts$/;

// E2E-14g (gestion v1, GM6-10): importacion desde planilla (L20) y alertas `owner_unsettled` y `coverage_deficit` (L21). Habilita
// `management` en A y C con su propia semilla, mueve el reloj del worker 40 dias y deja el resumen diario de A: corre DESPUES de E2E-14f
// (liquidaciones), nunca en paralelo con el. Cada spec corre en UN solo proyecto: tiene que estar en el `testIgnore` de `chromium`.
const GESTION_IMPORTACION_SPECS = /e2e-14-gestion-importacion-alertas\.spec\.ts$/;

// E2E-14h (gestion v1, GM6-10): recorrido completo de la gestion con A y B (G1, G15, B4, menu) y accesibilidad de G1 a G15. Corre
// DESPUES de E2E-14g.
const GESTION_RECORRIDO_SPECS = /e2e-14-gestion-recorrido\.spec\.ts$/;

const nextStart = (port: number): string =>
  `pnpm exec next start --hostname ${HOST} --port ${port}`;

// Los servidores se levantan desde el build (`pnpm test:e2e` lo hace antes via turbo `^build`).
// `reuseExistingServer: false`: un puerto ocupado debe fallar fuerte, no probar contra otra cosa.
const server = (opts: {
  name: string;
  command: string;
  cwd: string;
  url: string;
  env: Record<string, string>;
}) => ({
  ...opts,
  reuseExistingServer: false,
  timeout: 240_000,
  gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
  stdout: "pipe" as const,
  stderr: "pipe" as const,
});

const config = defineConfig({
  testDir: "./specs",
  // Playwright BORRA su carpeta de resultados al empezar: dos corridas simultaneas desde el mismo checkout no pueden
  // compartirla (el trace de una se borraba bajo la otra). Con otra base, cada una usa la suya.
  outputDir: PORT_BASE === DEFAULT_PORT_BASE ? "test-results" : `test-results-${String(PORT_BASE)}`,
  // Sin esperas fijas: las pruebas esperan condiciones (expect auto-retry), no tiempo.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [
        CATALOG_SPECS,
        ALONE_SPECS,
        EMAIL_SPECS,
        COMPLETE_SPECS,
        BLOG_SPECS,
        BLOGFLOW_SPECS,
        ...BACKOFFICE_SPECS,
        COBROS_SPECS,
        GESTION_SPECS,
        GESTION_CONTRATOS_SPECS,
        GESTION_CUOTAS_SPECS,
        GESTION_COBROS_SPECS,
        GESTION_ANULAR_SPECS,
        GESTION_LIQUIDACIONES_SPECS,
        SUSCRIPCION_SPECS,
        GESTION_IMPORTACION_SPECS,
        GESTION_RECORRIDO_SPECS,
      ],
    },
    // E2E-08 y las pruebas de inventario de M3-07 escriben en el tenant B (barrios, auditoria, outbox e
    // inmuebles de B) y varias pruebas de E2E-04 comparan la huella de B antes y despues. Para que no se
    // pisen, corren DESPUES, aparte.
    {
      name: "catalogo",
      use: { ...devices["Desktop Chrome"] },
      testMatch: CATALOG_SPECS,
      testIgnore: [REVALIDACION_SPECS, L13_SPECS, PROTOTIPO_SITIO_SPECS],
      dependencies: ["suscripcion"],
    },
    // Despues de `chromium` y antes de `catalogo`: ver SUSCRIPCION_SPECS.
    {
      name: "suscripcion",
      use: { ...devices["Desktop Chrome"] },
      testMatch: SUSCRIPCION_SPECS,
      dependencies: ["chromium"],
    },
    // Despues de `catalogo`: ver L13_SPECS.
    {
      name: "catalogo-l13",
      use: { ...devices["Desktop Chrome"] },
      testMatch: L13_SPECS,
      dependencies: ["catalogo"],
    },
    // Despues de `catalogo-l13`: ver PROTOTIPO_SITIO_SPECS.
    {
      name: "prototipo-sitio",
      use: { ...devices["Desktop Chrome"] },
      testMatch: PROTOTIPO_SITIO_SPECS,
      dependencies: ["catalogo-l13"],
    },
    // Despues de `prototipo-sitio` y antes de `aislado`: ver REVALIDACION_SPECS.
    {
      name: "revalidacion",
      use: { ...devices["Desktop Chrome"] },
      testMatch: REVALIDACION_SPECS,
      dependencies: ["prototipo-sitio"],
    },
    {
      name: "aislado",
      use: { ...devices["Desktop Chrome"] },
      testMatch: ALONE_SPECS,
      dependencies: ["revalidacion"],
    },
    {
      name: "correo",
      use: { ...devices["Desktop Chrome"] },
      testMatch: EMAIL_SPECS,
      dependencies: ["aislado"],
    },
    {
      name: "completo",
      use: { ...devices["Desktop Chrome"] },
      testMatch: COMPLETE_SPECS,
      dependencies: ["correo"],
    },
    {
      name: "blog",
      use: { ...devices["Desktop Chrome"] },
      testMatch: BLOG_SPECS,
      dependencies: ["completo"],
    },
    {
      name: "blogflujo",
      use: { ...devices["Desktop Chrome"] },
      testMatch: BLOGFLOW_SPECS,
      dependencies: ["blog"],
    },
    {
      name: "backoffice-editor",
      use: { ...devices["Desktop Chrome"] },
      testMatch: BACKOFFICE_EDITOR_SPECS,
      dependencies: ["blog"],
    },
    {
      name: "backoffice-alta",
      use: { ...devices["Desktop Chrome"] },
      testMatch: BACKOFFICE_ALTA_SPECS,
      dependencies: ["backoffice-editor"],
    },
    {
      name: "backoffice-revision",
      use: { ...devices["Desktop Chrome"] },
      testMatch: BACKOFFICE_REVISION_SPECS,
      dependencies: ["backoffice-alta"],
    },
    {
      name: "cobros",
      use: { ...devices["Desktop Chrome"] },
      testMatch: COBROS_SPECS,
      dependencies: ["backoffice-revision"],
    },
    {
      name: "gestion",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_SPECS,
      dependencies: ["cobros"],
    },
    {
      name: "gestion-contratos",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_CONTRATOS_SPECS,
      dependencies: ["gestion"],
    },
    {
      name: "gestion-cuotas",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_CUOTAS_SPECS,
      dependencies: ["gestion-contratos"],
    },
    {
      name: "gestion-cobros",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_COBROS_SPECS,
      dependencies: ["gestion-cuotas"],
    },
    {
      name: "gestion-anular",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_ANULAR_SPECS,
      dependencies: ["gestion-cobros"],
    },
    {
      name: "gestion-liquidaciones",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_LIQUIDACIONES_SPECS,
      dependencies: ["gestion-anular"],
    },
    {
      name: "gestion-importacion",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_IMPORTACION_SPECS,
      dependencies: ["gestion-liquidaciones"],
    },
    {
      name: "gestion-recorrido",
      use: { ...devices["Desktop Chrome"] },
      testMatch: GESTION_RECORRIDO_SPECS,
      dependencies: ["gestion-importacion"],
    },
  ],
  webServer: [
    // Fakes de integraciones (Cloudinary falso por HTTP). Sin build: corre con tsx desde el codigo fuente.
    server({
      name: "fakes",
      command: "pnpm exec tsx src/server.ts",
      cwd: fileURLToPath(new URL("../../infra/fakes", import.meta.url)),
      url: `${URLS.fakes}/health`,
      // El fake de Resend reenvia cada email aceptado al Mailpit de la corrida (E2E-01 lee los correos de ahi).
      env: { PORT: String(PORTS.fakes), MAILPIT_URL: loadWorld().mailpitUrl },
    }),
    server({
      name: "api",
      command: "node dist/server.js",
      cwd: appDir("api"),
      url: `${URLS.api}/health`,
      env: apiEnv(),
    }),
    // Segunda API (M4-05): mismo `dist/server.js`, pero con la fuente de features leida de un archivo (el punto
    // donde M8 conectara `TenantFeature`). Solo la usa el sitio de Omega: ver `support/features-loader`.
    server({
      name: "api-features",
      // `documents-loader` vuelca a disco los PDF que guarda el almacen falso de documentos (E2E-14d lee el texto de los recibos).
      command:
        "node --import ../../tests/e2e/support/features-loader/register.mjs --import ../../tests/e2e/support/documents-loader/register.mjs dist/server.js",
      cwd: appDir("api"),
      url: `${URLS.apiFeatures}/health`,
      env: apiFeaturesEnv(),
    }),
    // Tercera API (D43): Mercado Pago real (cliente HTTP) contra el simulador del servidor de fakes; recibe sus webhooks.
    server({
      name: "api-billing",
      command: "node dist/server.js",
      cwd: appDir("api"),
      url: `${URLS.apiBilling}/health`,
      env: apiBillingEnv(),
    }),
    // Compuerta entre el sitio de A y la API: reenvia todo y, a pedido de una prueba, retiene respuestas (ver `support/api-gate.mjs`).
    server({
      name: "api-gate",
      command: "node support/api-gate.mjs",
      cwd: fileURLToPath(new URL(".", import.meta.url)),
      url: `${URLS.apiGate}/__gate/state`,
      env: { GATE_PORT: String(PORTS.apiGate), GATE_TARGET: URLS.api },
    }),
    server({
      name: "site-a",
      // Cada instancia (A, B y F) corre desde SU copia del build (`.next-a`, `.next-b`, `.next-f`) y `.next` queda
      // virgen: un `next start` escribe en disco las paginas de ISR que genera, y la copia de otra instancia las
      // heredaria (el sitio de B serviria la home de A de una corrida anterior).
      command: `node ../../tests/e2e/support/clone-build.mjs .next ${dist("a")} && ${nextStart(PORTS.siteA)}`,
      cwd: appDir("site"),
      // `/robots.txt` no consulta la API: el sitio esta "arriba" aunque la API aun no tenga su configuracion.
      url: `${URLS.siteA}/robots.txt`,
      env: { ...SITE_ENVS.A, NEXT_DIST_DIR: dist("a") },
    }),
    server({
      name: "site-b",
      // Cache de ISR propia: copia del build en `.next-b` (ver support/clone-build.mjs).
      command: `node ../../tests/e2e/support/clone-build.mjs .next ${dist("b")} && ${nextStart(PORTS.siteB)}`,
      cwd: appDir("site"),
      url: `${URLS.siteB}/robots.txt`,
      env: { ...SITE_ENVS.B, NEXT_DIST_DIR: dist("b") },
    }),
    server({
      name: "site-f",
      // BUILD DE PRODUCCION propio (`VERCEL_ENV=production` al compilar, como en Vercel): `robots.txt`, las cabeceras
      // (sin `X-Robots-Tag`) y el origen canonico se fijan en el build, asi que no alcanza con la variable en runtime.
      // Sale en su propia carpeta (`.next-f`): es tambien su cache de ISR.
      // `next build` reescribe `next-env.d.ts` con esa carpeta: se restaura (ver `support/restore-next-env.mjs`).
      command: `pnpm exec next build && node ../../tests/e2e/support/restore-next-env.mjs next-env.d.ts ${dist("f")} && ${nextStart(PORTS.siteF)}`,
      cwd: appDir("site"),
      url: `${URLS.siteF}/robots.txt`,
      env: { ...SITE_ENVS.F, NEXT_DIST_DIR: dist("f") },
    }),
    server({
      name: "smartprop",
      command: nextStart(PORTS.smartprop),
      cwd: appDir("smartprop"),
      url: URLS.smartpropBase,
      env: smartpropEnv(),
    }),
    // Segunda instancia del panel y el backoffice (D43): su API es `apiBilling`.
    server({
      name: "smartprop-billing",
      command: nextStart(PORTS.smartpropBilling),
      cwd: appDir("smartprop"),
      url: URLS.smartpropBillingBase,
      env: smartpropBillingEnv(),
    }),
  ],
});

// Cada spec corre en UN solo proyecto: un proyecto encadenado que ademas recoge `chromium` corre en paralelo con todo y rompe, segun el
// momento, a las pruebas que suponen el estado global que ese spec cambia (blog de A, `/pt` de A...). Falla al cargar la configuracion.
const partitionErrors = findPartitionErrors(
  config.projects ?? [],
  listSpecFiles(fileURLToPath(new URL("./specs", import.meta.url))),
);
if (partitionErrors.length > 0) {
  throw new Error(
    ["playwright.config.ts: proyectos mal repartidos", ...partitionErrors].join("\n  "),
  );
}

export default config;
