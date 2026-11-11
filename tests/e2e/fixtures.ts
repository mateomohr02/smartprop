import { test as base, expect } from "@playwright/test";
import { TENANT_A, TENANT_B, type TestTenant } from "@smartprop/test-seed";
import { URLS } from "./environment";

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
}

/** Valores fijos como fixtures de opcion: el entorno E2E es el mismo para todas las pruebas. */
export const test = base.extend<Fixtures>({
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
});

export { expect };
