import { createHash } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";
import { URLS } from "./environment";
import { createApi, type Api } from "./support/api";
import { TestDb } from "./support/db";
import { loadWorld, type World } from "./support/world";

/**
 * Worker controlable (docs/desarrollo/estrategia-pruebas.md §2: "runOnce a pedido").
 *
 * TODO(M1-06): el worker y el outbox todavia no existen. Cuando existan, `runOnce()` debe invocar
 * una pasada del worker (por el endpoint interno habilitado solo con NODE_ENV=test o levantando el
 * proceso con un flag) y esperar a que termine. No se simula aca: mientras no exista, falla.
 */
export interface WorkerControl {
  runOnce(): Promise<void>;
}

/**
 * Reloj de prueba.
 * TODO(M1-06): endpoint interno de la API (solo NODE_ENV=test) para mover el `Clock` inyectable.
 * Mientras no exista, las pruebas de M1 no esperan tiempo: el 2FA usa codigos calculados con el secreto
 * sembrado y los plazos (token vencido) se siembran ya vencidos en la base.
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
  worker: WorkerControl;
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
  worker: async ({ apiUrl: _apiUrl }, use) => {
    // TODO(M1-06): usar `_apiUrl` para pedirle a la API (NODE_ENV=test) una pasada del worker.
    await use({
      runOnce() {
        return Promise.reject(new Error("Worker no implementado todavia (pendiente M1-06)"));
      },
    });
  },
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
