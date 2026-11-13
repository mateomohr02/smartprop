import { createHash } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";
import { URLS } from "./environment";
import { createApi, type Api } from "./support/api";
import { TestDb } from "./support/db";
import { WorkerHarness } from "./support/worker";
import { loadWorld, type World } from "./support/world";

/**
 * Reloj de prueba: el del worker (`worker.clock`, `worker.advance(ms)`), inyectado en el runner del outbox y en los
 * crons (ver `support/worker.ts`). La API (proceso aparte) usa el reloj del sistema; el worker de la prueba sigue
 * a la hora real y suma el desplazamiento, asi que los reintentos y plazos se alcanzan sin esperar. Un endpoint
 * para mover el reloj de la API (`NODE_ENV=test`) sigue pendiente (M1-06): las pruebas que lo necesitan (cortes
 * de dia, plazos de suscripcion) llegan con M6/M8.
 */

export interface SiteFixture {
  readonly url: string;
  readonly tenant: TestTenant;
}

interface Fixtures {
  /** Sitio del tenant A (instancia de apps/site con el TENANT_ID de A). */
  siteA: SiteFixture;
  /** Sitio del tenant B (misma plantilla, TENANT_ID de B). */
  siteB: SiteFixture;
  apiUrl: string;
  /** Base del panel y backoffice (incluye el basePath /smartprop). */
  smartpropUrl: string;
  /** API de servidor a servidor (sin jar de cookies). */
  api: Api;
  /**
   * IP "del visitante" de ESTA prueba. Se manda en `X-Forwarded-For` desde el navegador; el servidor de
   * SmartProp la firma (`X-SP-Client-*`) y la API la usa como clave del rate limit. Es unica por prueba
   * para que los contadores por IP de una no afecten a otra.
   */
  clientIp: string;
}

interface WorkerFixtures {
  /**
   * Worker controlable de ESTE worker de Playwright (`runOnce({ tenantIds })`, `runCatalogReassign`, reloj
   * inyectado, sitio falso en memoria). Siempre se limita por tenant: ver `support/worker.ts`.
   */
  worker: WorkerHarness;
  world: World;
  db: TestDb;
}

/** IP determinista por prueba, en 10.0.0.0/8 (sin colisiones con la IP real del socket, 127.0.0.1). */
function ipFor(title: string, retry: number, repeat: number): string {
  const h = createHash("sha256").update(`${title}|${retry}|${repeat}`).digest();
  return `10.${h[0]}.${h[1]}.${(h[2] ?? 0) % 254 || 1}`;
}

/** Valores fijos como fixtures de opcion: el entorno E2E es el mismo para todas las pruebas. */
export const test = base.extend<Fixtures, WorkerFixtures>({
  siteA: [{ url: URLS.siteA, tenant: TENANT_A }, { option: true }],
  siteB: [{ url: URLS.siteB, tenant: TENANT_B }, { option: true }],
  apiUrl: [URLS.api, { option: true }],
  smartpropUrl: [URLS.smartpropBase, { option: true }],
  worker: [
    async ({ world }, use) => {
      const harness = WorkerHarness.create(world);
      await use(harness);
      await harness.close();
    },
    { scope: "worker" },
  ],
  world: [
    // eslint-disable-next-line no-empty-pattern -- Playwright exige la desestructuracion
    async ({}, use) => {
      await use(loadWorld());
    },
    { scope: "worker" },
  ],
  db: [
    async ({ world }, use) => {
      const db = await TestDb.connect(world.db.migratorUri);
      await use(db);
      await db.end();
    },
    { scope: "worker" },
  ],
  api: async ({ playwright }, use) => {
    await use(createApi(playwright));
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright exige la desestructuracion
  clientIp: async ({}, use, testInfo) => {
    await use(ipFor(testInfo.titlePath.join(" > "), testInfo.retry, testInfo.repeatEachIndex));
  },
  context: async ({ context, clientIp }, use) => {
    await context.setExtraHTTPHeaders({ "x-forwarded-for": clientIp });
    await use(context);
  },
});

export { expect };

/**
 * Uso exclusivo del worker durante TODO el archivo (llamar una vez, a nivel del archivo). Una pasada del worker
 * procesa todo lo pendiente de un tenant, tambien lo que dejaron otras pruebas: si dos archivos que escriben
 * trabajos en el outbox de A o B corren a la vez, una pasada se roba los trabajos del otro (y cambia la huella
 * que el otro compara). El candado es de Postgres, entre procesos de Playwright; hay que usarlo junto con
 * `test.describe.configure({ mode: "serial" })` para que el archivo corra en un solo proceso.
 */
export function exclusiveWorker(): void {
  test.beforeAll(async ({ worker }) => {
    test.setTimeout(600_000);
    await worker.lock();
  });
  test.afterAll(async ({ worker }) => {
    await worker.unlock();
  });
}
