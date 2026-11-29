import { IDEMPOTENCY_KEY_HEADER, REVALIDATE_AUTH_SCHEME, REVALIDATE_PATH } from "@smartprop/shared";
import {
  RevalidateError,
  type RevalidateRequest,
  type SiteRevalidator,
} from "../../../apps/api/src/integrations/revalidate/index.js";
import { createDefaultCatalogReferenceRegistry } from "../../../apps/api/src/modules/catalog/catalog-references.js";
import { initModels } from "../../../apps/api/src/db/models/index.js";
import { createSequelize } from "../../../apps/api/src/db/sequelize.js";
import type { Clock } from "../../../apps/api/src/shared/clock/index.js";
import { createAesGcmCipher } from "../../../apps/api/src/shared/crypto/index.js";
import {
  createOutboxRunner,
  HandlerRegistry,
  type RunSummary,
} from "../../../apps/api/src/shared/outbox/index.js";
import {
  reassignMergedNeighborhoods,
  type ReassignSummary,
} from "../../../apps/api/src/worker/jobs/reassign-neighborhoods.js";
import {
  summarizeMetrics,
  type SummarizeMetricsSummary,
} from "../../../apps/api/src/worker/jobs/summarize-metrics.js";
import {
  generateInstallments,
  type InstallmentsGenerateSummary,
} from "../../../apps/api/src/worker/jobs/installments-generate.js";
import {
  runAdjustmentsPrepare,
  type AdjustmentsPrepareSummary,
} from "../../../apps/api/src/worker/jobs/adjustments-prepare.js";
import {
  runManagementAlerts,
  type ManagementAlertsSummary,
} from "../../../apps/api/src/worker/jobs/management-alerts.js";
import {
  runIndexSync,
  type IndexSyncSummary,
} from "../../../apps/api/src/worker/jobs/index-sync.js";
import type { IndexProviders } from "../../../apps/api/src/integrations/index-provider/index.js";
import { createRevalidateHandler } from "../../../apps/api/src/worker/handlers/revalidate.handler.js";
import { createManagementImportHandler } from "../../../apps/api/src/worker/handlers/management-import.handler.js";
import {
  runManagementStats,
  type ManagementStatsSummary,
} from "../../../apps/api/src/worker/jobs/management-stats.js";
import {
  runManagementSweep,
  type ManagementSweepSummary,
} from "../../../apps/api/src/worker/jobs/management-sweep.js";
import {
  DocumentStorageError,
  type DocumentStorage,
} from "../../../apps/api/src/integrations/document-storage/index.js";
import {
  ResendEmailSender,
  type EmailMessage,
  type EmailSender,
} from "../../../apps/api/src/integrations/email/index.js";
import { registerEmailHandlers } from "../../../apps/api/src/worker/handlers/index.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { featuresFile } from "./features";
import { URLS } from "../environment";
import type { World } from "./world";
import { recordRevalidation } from "./revalidation-ledger";

type Sequelize = ReturnType<typeof createSequelize>;

/**
 * Reloj de prueba del worker. Sigue a la hora real (la API, un proceso aparte, encola con `SystemClock`) y
 * suma un desplazamiento que la prueba mueve con `advance`: asi los jobs recien encolados ya estan vencidos y
 * los reintentos con espera creciente se alcanzan SIN esperar (ni un `sleep`).
 */
export class TestClock implements Clock {
  private offsetMs = 0;

  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }

  advance(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("TestClock.advance: ms invalido");
    this.offsetMs += ms;
  }

  /** Mueve el reloj hasta un instante futuro (nunca hacia atras: el reloj de la prueba solo avanza). */
  advanceTo(target: Date): void {
    const ms = target.getTime() - this.now().getTime();
    if (ms < 0) throw new RangeError("TestClock.advanceTo: el instante ya paso");
    this.offsetMs += ms;
  }
}

/** Mismos valores por defecto que `WORKER_*` de la configuracion real del worker. */
export const WORKER_DEFAULTS = {
  maxAttempts: 5,
  leaseMs: 60_000,
  backoffBaseMs: 30_000,
  backoffMaxMs: 3_600_000,
} as const;

const SILENT = { info() {}, warn() {}, error() {} };

/**
 * Almacen de documentos del worker de la prueba (solo lectura): el PDF de una liquidacion lo guarda el almacen FALSO en memoria de
 * la API con features; `documents-loader` lo vuelca a `<E2E_FEATURES_FILE>.docs/<clave>`. El handler del email lo lee de ahi para
 * adjuntarlo, igual que lo leeria de R2. Todo lo demas falla: el worker de la prueba nunca escribe documentos.
 */
export class DiskDocumentStorage implements DocumentStorage {
  put(): Promise<void> {
    return Promise.reject(new DocumentStorageError("rejected", "solo lectura"));
  }

  get(_tenantId: string, key: string): Promise<Buffer> {
    try {
      return Promise.resolve(readFileSync(join(`${featuresFile()}.docs`, encodeURIComponent(key))));
    } catch {
      return Promise.reject(new DocumentStorageError("not_found", "documento no encontrado"));
    }
  }

  signedDownloadUrl(): Promise<string> {
    return Promise.reject(new DocumentStorageError("rejected", "solo lectura"));
  }

  delete(): Promise<void> {
    return Promise.reject(new DocumentStorageError("rejected", "solo lectura"));
  }
}

/** Un email que el worker entrego al proveedor (el fake de Resend), con sus adjuntos: el fake no los reenvia a Mailpit. */
export interface SentEmail {
  readonly to: readonly string[];
  readonly subject: string;
  readonly idempotencyKey: string;
  readonly attachments: ReadonlyArray<{
    readonly filename: string;
    readonly contentType: string;
    readonly content: Buffer;
  }>;
}

/** Envoltorio del proveedor real: deja registrado cada envio ACEPTADO (con adjuntos) y reenvia el error si el proveedor falla. */
class RecordingEmailSender implements EmailSender {
  readonly sent: SentEmail[] = [];

  constructor(private readonly inner: EmailSender) {}

  async send(message: EmailMessage): Promise<void> {
    await this.inner.send(message);
    this.sent.push({
      to: message.to,
      subject: message.subject,
      idempotencyKey: message.idempotencyKey,
      attachments: (message.attachments ?? []).map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: Buffer.from(a.content),
      })),
    });
  }
}

/** Una llamada que el worker hizo al sitio (falso) de un tenant. */
export interface SiteCall {
  readonly host: string;
  readonly secret: string;
  readonly tags: readonly string[];
  readonly idempotencyKey: string;
}

/**
 * Sitio FALSO del tenant para el worker: registra cada llamada y falla a pedido POR PUBLICACION (los tags llevan
 * `listing:<id>`). Asi la caida simulada de una prueba no afecta a los trabajos de otras pruebas que el mismo
 * pase del worker procese (una pasada procesa todo lo pendiente del tenant).
 */
export class ControlledRevalidator implements SiteRevalidator {
  readonly calls: SiteCall[] = [];
  private readonly rules = new Map<string, { remaining: number | null }>();
  private routes = new Map<string, string>();

  /**
   * Reenvia las llamadas al sitio REAL: `host` (el `Tenant.domain` que usa el worker) -> URL base de la instancia de
   * `apps/site` de ese tenant en la corrida. Hace lo mismo que `HttpSiteRevalidator` (POST `/api/revalidate` con el
   * Bearer del tenant y la `Idempotency-Key` del trabajo), pero por HTTP plano al sitio local: el cliente real exige
   * https y un dominio publico. Sin rutas, el sitio es FALSO (solo se registra la llamada).
   */
  forwardTo(routes: Readonly<Record<string, string>>): void {
    this.routes = new Map(Object.entries(routes));
  }

  clearForwarding(): void {
    this.routes = new Map();
  }

  /** Hace que el sitio falle `times` veces (o siempre) al revalidar la publicacion. */
  failFor(listingId: string, times: number | "always"): void {
    this.rules.set(`listing:${listingId}`, { remaining: times === "always" ? null : times });
  }

  clearFor(listingId: string): void {
    this.rules.delete(`listing:${listingId}`);
  }

  callsForListing(listingId: string): SiteCall[] {
    return this.calls.filter((call) => call.tags.includes(`listing:${listingId}`));
  }

  async revalidate(request: RevalidateRequest): Promise<void> {
    this.calls.push({
      host: request.host,
      secret: request.secret,
      tags: [...request.tags],
      idempotencyKey: request.idempotencyKey,
    });
    for (const tag of request.tags) {
      const rule = this.rules.get(tag);
      if (!rule) continue;
      if (rule.remaining === null) throw new RevalidateError("unavailable", 503);
      if (rule.remaining > 0) {
        rule.remaining -= 1;
        throw new RevalidateError("unavailable", 503);
      }
    }
    const base = this.routes.get(request.host);
    if (!base) return;
    const response = await fetch(`${base}${REVALIDATE_PATH}`, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `${REVALIDATE_AUTH_SCHEME} ${request.secret}`,
        [IDEMPOTENCY_KEY_HEADER]: request.idempotencyKey,
      },
      body: JSON.stringify({ tags: request.tags }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new RevalidateError("unavailable", response.status);
    recordRevalidation(base);
  }
}

/** Candado ENTRE PROCESOS (Postgres) para las pruebas que usan el worker: ver `lock`. */
const WORKER_LOCK_KEY = 7_300_001;

export interface RunOptions {
  /** Tenants a procesar. OBLIGATORIO: una pasada sobre todos tocaria los jobs de las demas pruebas. */
  tenantIds: readonly string[];
}

/**
 * Worker controlable del E2E (docs/desarrollo/estrategia-pruebas.md §2): el MISMO codigo que el worker real
 * (runner del outbox con `SKIP LOCKED`, handler `revalidate`, handler provisional de `admin_alert`, cron
 * `catalog-reassign`) corrido "una pasada a pedido" en el proceso de la prueba, con el rol `app` (RLS activo),
 * un reloj inyectado y un sitio FALSO en memoria (`FakeSiteRevalidator`: nunca se llama a un sitio real).
 */
export class WorkerHarness {
  readonly clock = new TestClock();
  readonly revalidator = new ControlledRevalidator();
  /**
   * Proveedor de email del worker de la prueba (M5-06): la implementacion REAL (`ResendEmailSender`) contra el fake de
   * Resend del servidor de fakes (`<fakes>/resend`), que reenvia cada correo a Mailpit; las pruebas lo leen con
   * `support/mailpit.ts`. Ya no hay un envio falso en memoria. Los fallos del proveedor se inyectan en el fake
   * (`POST <fakes>/__control/faults`), no en el codigo de la prueba.
   */
  private readonly resend = new ResendEmailSender({
    apiKey: "re_test_e2e_key",
    baseUrl: `${URLS.fakes}/resend`,
    timeoutMs: 10_000,
  });
  /** Envia con el Resend real contra el fake y registra cada envio aceptado (`sentEmails`), adjuntos incluidos. */
  readonly emailSender = new RecordingEmailSender(this.resend);
  /** Emails aceptados por el proveedor desde que se creo el worker, con sus adjuntos (los mas viejos primero). */
  get sentEmails(): readonly SentEmail[] {
    return this.emailSender.sent;
  }

  private lockClient: Client | undefined;
  private readonly runner: ReturnType<typeof createOutboxRunner>;
  private readonly references = createDefaultCatalogReferenceRegistry();

  private constructor(
    private readonly sequelize: Sequelize,
    private readonly world: World,
  ) {
    const registry = new HandlerRegistry();
    registry.register(
      "revalidate",
      createRevalidateHandler({
        sequelize,
        revalidator: this.revalidator,
        cipher: createAesGcmCipher([world.secrets.encryption]),
        logger: SILENT,
        maxAttempts: WORKER_DEFAULTS.maxAttempts,
      }),
    );
    // M5-03/M5-06: handlers reales de `email` y `admin_alert` con el Resend REAL contra el servidor de fakes (que lo
    // reenvia a Mailpit). Nada sale a internet.
    registerEmailHandlers(registry, {
      sequelize,
      sender: this.emailSender,
      // GM5-07: el PDF de la liquidacion se adjunta leyendolo del volcado a disco del almacen falso de la API con features.
      documentStorage: new DiskDocumentStorage(),
      logger: SILENT,
      maxAttempts: WORKER_DEFAULTS.maxAttempts,
      fallbackFromAddress: "avisos@smartprop.example.com",
      confirmationPerTenantPerHour: 60,
      adminAlertRecipients: ["alertas@smartprop.example.com"],
      // D29: base de los enlaces de invitacion y recuperacion (el origen de `apps/smartprop` de la corrida).
      appBaseUrl: new URL(URLS.smartpropBase).origin,
    });
    // GM6-04 (L20): aplica una importacion confirmada, con los servicios reales del dominio y el reloj de la prueba.
    registry.register(
      "management_import",
      createManagementImportHandler({
        sequelize,
        logger: SILENT,
        maxAttempts: WORKER_DEFAULTS.maxAttempts,
      }),
    );
    this.runner = createOutboxRunner({
      sequelize,
      registry,
      logger: SILENT,
      config: { ...WORKER_DEFAULTS },
      jitter: () => 0,
    });
  }

  static create(world: World): WorkerHarness {
    const sequelize = createSequelize(world.db.appUri, { poolMax: 3 });
    initModels(sequelize);
    return new WorkerHarness(sequelize, world);
  }

  /**
   * Toma el uso exclusivo del worker entre TODOS los procesos de Playwright (`pg_advisory_lock`, bloquea hasta
   * conseguirlo). Una pasada procesa todo lo pendiente de un tenant, tambien lo de otra prueba: dos archivos que
   * usan el worker sobre el mismo tenant se robarian trabajos a mitad de la prueba. Cada archivo lo toma en
   * `beforeAll` y lo suelta en `afterAll`.
   */
  async lock(): Promise<void> {
    if (this.lockClient) return;
    const client = new Client({ connectionString: this.world.db.migratorUri });
    await client.connect();
    await client.query("SELECT pg_advisory_lock($1)", [WORKER_LOCK_KEY]);
    this.lockClient = client;
  }

  async unlock(): Promise<void> {
    const client = this.lockClient;
    this.lockClient = undefined;
    if (client) await client.end(); // cerrar la sesion libera el candado
  }

  /** Una pasada del outbox (todas las rondas) limitada a los tenants indicados. */
  runOnce(options: RunOptions): Promise<RunSummary> {
    return this.runner.runOnce(this.clock, { tenantIds: options.tenantIds });
  }

  /** Una pasada del cron `catalog-reassign` (D9) para los tenants indicados. */
  runCatalogReassign(options: RunOptions): Promise<ReassignSummary> {
    return reassignMergedNeighborhoods(
      { sequelize: this.sequelize, references: this.references.tenantReferences() },
      this.clock,
      { tenantIds: options.tenantIds },
    );
  }

  /**
   * Una pasada del cron `metrics-summary` (L06: resumen nocturno + retencion del crudo + sales vencidas) con el reloj de la
   * prueba y limitada a los tenants indicados. El mismo codigo del worker real; el dia que cierra depende de `advance`.
   */
  runMetricsSummary(options: RunOptions): Promise<SummarizeMetricsSummary> {
    return summarizeMetrics({ sequelize: this.sequelize }, this.clock, {
      tenantIds: options.tenantIds,
    });
  }

  /**
   * Una pasada del cron `installments-generate` (L15) con el reloj de la prueba, limitada a los tenants indicados. El mismo codigo
   * del worker real: el dia local de cada tenant sale de su `timezone` y de este reloj.
   */
  runInstallmentsGenerate(options: RunOptions): Promise<InstallmentsGenerateSummary> {
    return generateInstallments({ sequelize: this.sequelize }, this.clock, {
      tenantIds: options.tenantIds,
    });
  }

  /** Una pasada del cron `adjustments-prepare` (L16): una vez por dia local y tenant. */
  runAdjustmentsPrepare(options: RunOptions): Promise<AdjustmentsPrepareSummary> {
    return runAdjustmentsPrepare({ sequelize: this.sequelize }, this.clock, {
      tenantIds: options.tenantIds,
    });
  }

  /** Una pasada del cron `management-alerts` (L21): a partir de las 07:00 locales y una vez por dia local y tenant. */
  runManagementAlerts(options: RunOptions): Promise<ManagementAlertsSummary> {
    return runManagementAlerts({ sequelize: this.sequelize }, this.clock, {
      tenantIds: options.tenantIds,
    });
  }

  /**
   * Una pasada del cron `management-sweep` (GM6-05; L20-17): vence las importaciones sin confirmar de mas de 7 dias y vacia o borra las
   * filas viejas, con el reloj de la prueba. Los documentos se purgan contra el almacen de solo lectura de la prueba.
   */
  runManagementSweep(options: RunOptions): Promise<ManagementSweepSummary> {
    return runManagementSweep(
      { sequelize: this.sequelize, storage: new DiskDocumentStorage() },
      this.clock,
      { tenantIds: options.tenantIds },
    );
  }

  /** Una pasada del cron `management-stats` (GM6-05): los conteos del backoffice, una vez por dia local y tenant. */
  runManagementStats(options: RunOptions): Promise<ManagementStatsSummary> {
    return runManagementStats({ sequelize: this.sequelize }, this.clock, {
      tenantIds: options.tenantIds,
    });
  }

  /** Una pasada de `index-sync` (L16-01..03) con los proveedores que se le den (en la prueba, `FakeIndexProvider`). */
  runIndexSync(providers: IndexProviders): Promise<IndexSyncSummary> {
    return runIndexSync({ sequelize: this.sequelize, providers }, this.clock);
  }

  /** Mueve el reloj del worker (backoff de los reintentos, plazos). */
  advance(ms: number): void {
    this.clock.advance(ms);
  }

  async close(): Promise<void> {
    await this.unlock();
    await this.sequelize.close();
  }
}
