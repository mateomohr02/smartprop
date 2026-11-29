import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initModels } from "../../src/db/models/index.js";
import { SystemClock } from "../../src/shared/clock/index.js";
import {
  createOutboxRunner,
  HandlerRegistry,
  type JobContext,
  type RunnerConfig,
} from "../../src/shared/outbox/index.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { clearOutbox, insertJob, outboxRows } from "../../test-utils/outbox.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedTwoTenants, type SeedResult } from "../../test-utils/seed.js";

/**
 * Renovacion de la reserva de un job largo (revision GM6-11, punto 3; OBS-GM609-2). Postgres real, rol `app`, reloj REAL (la reserva y el
 * latido se miden en tiempo de pared: no se puede probar con un reloj de prueba congelado). Reserva de 400 ms y latido cada 100 ms; los
 * handlers esperan una compuerta que la prueba abre, nunca un `sleep` fijo. Cada prueba cierra su compuerta al terminar.
 */

const LEASE_MS = 400;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("outbox · renovacion de la reserva de un job de trabajo largo", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let sequelize: Sequelize;
  let seed: SeedResult;
  const clock = new SystemClock();

  const runner = (registry: HandlerRegistry, config: Partial<RunnerConfig> = {}) =>
    createOutboxRunner({
      sequelize,
      registry,
      jitter: () => 0,
      config: {
        maxAttempts: 3,
        leaseMs: LEASE_MS,
        heartbeatEveryMs: 100,
        backoffBaseMs: 1_000,
        backoffMaxMs: 60_000,
        ...config,
      },
    });
  const only = () => ({ tenantIds: [seed.a.id] });
  const enqueueOne = (key: string) =>
    insertJob(migrator, { tenantId: seed.a.id, key, nextRunAt: new Date(Date.now() - 1_000) });
  /** Espera (acotada) a que el primer runner haya reclamado el job: recien ahi otro runner puede sondearlo. */
  const untilClaimed = async (id: string) => {
    const limit = Date.now() + 10_000;
    while (Date.now() < limit) {
      if ((await outboxRows(migrator, `"id" = '${id}'`))[0]!.attempts >= 1) return;
      await wait(10);
    }
    throw new Error("el job no se reclamo");
  };
  const idle = new HandlerRegistry(); // un runner sin handlers: si reclamara el job, el cierre seria `NoHandler` y `claimed` lo delata

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    sequelize = connectSequelize(pg.appUri);
    initModels(sequelize);
    seed = await seedTwoTenants(migrator);
  }, 240_000);
  beforeEach(async () => {
    await clearOutbox(migrator);
  });
  afterAll(async () => {
    await sequelize?.close();
    await migrator?.end();
    await pg?.stop();
  });

  it("mientras el handler corre (mas de 3 reservas) ningun otro runner reclama el job y el intento no se consume de mas", async () => {
    const id = await enqueueOne("long:1");
    const release = gate();
    let observed: JobContext | undefined;
    const registry = new HandlerRegistry().register(
      "email",
      async (job) => {
        observed = job;
        await release.promise;
      },
      { longRunning: { maxRuntimeMs: 30_000 } },
    );
    const first = runner(registry).runOnce(clock, only());
    await untilClaimed(id);
    // Otro runner (otra instancia, misma base) sondea durante 3 reservas completas.
    const until = Date.now() + LEASE_MS * 3;
    let claimedByOthers = 0;
    while (Date.now() < until) {
      claimedByOthers += (await runner(idle).runOnce(clock, only())).claimed;
      await wait(60);
    }
    expect(claimedByOthers).toBe(0);
    const during = (await outboxRows(migrator, `"id" = '${id}'`))[0]!;
    expect(during).toMatchObject({ status: "pending", attempts: 1 });
    expect(during.nextRunAt.getTime()).toBeGreaterThan(Date.now()); // la reserva sigue vigente
    release.open();
    const summary = await first;
    expect(summary).toMatchObject({ claimed: 1, done: 1, retried: 0, failed: 0, lost: 0 });
    expect(observed?.signal.aborted).toBe(false);
    expect(await outboxRows(migrator, `"id" = '${id}'`)).toEqual([
      expect.objectContaining({ status: "done", attempts: 1, lastError: null }),
    ]);
  }, 30_000);

  it("control: el mismo handler SIN declararse de trabajo largo pierde la reserva, se corta y otro runner lo retoma", async () => {
    const id = await enqueueOne("short:1");
    const release = gate();
    const registry = new HandlerRegistry().register("email", () => release.promise);
    const first = runner(registry).runOnce(clock, only());
    await untilClaimed(id);
    let claimedByOthers = 0;
    const until = Date.now() + 15_000; // cota holgada: con la PC cargada el sondeo puede tardar
    const other = new HandlerRegistry().register("email", () => Promise.resolve());
    while (claimedByOthers === 0 && Date.now() < until) {
      claimedByOthers += (await runner(other).runOnce(clock, only())).claimed;
      await wait(60);
    }
    release.open();
    const summary = await first;
    expect(claimedByOthers).toBe(1);
    expect(summary.retried + summary.lost).toBe(1); // el primero vencio con `HandlerTimeout`
    const row = (await outboxRows(migrator, `"id" = '${id}'`))[0]!;
    expect(row.attempts).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("si la fila deja de ser de este intento (otro runner la retomo), se aborta `signal` y el cierre no pisa al otro: lost", async () => {
    const id = await enqueueOne("lost:1");
    let signal: AbortSignal | undefined;
    const aborted = gate();
    const registry = new HandlerRegistry().register(
      "email",
      async (job) => {
        signal = job.signal;
        job.signal.addEventListener("abort", () => aborted.open());
        await aborted.promise; // el handler solo termina cuando le avisan
      },
      { longRunning: { maxRuntimeMs: 30_000 } },
    );
    const first = runner(registry).runOnce(clock, only());
    // Alguien retoma el job: el numero de intento cambia bajo los pies del primer runner.
    await wait(50);
    await migrator.query(`UPDATE "OutboxJob" SET "attempts" = "attempts" + 1 WHERE "id" = $1`, [
      id,
    ]);
    const summary = await first;
    expect(signal?.aborted).toBe(true);
    expect(summary).toMatchObject({ lost: 1, done: 0 });
    const row = (await outboxRows(migrator, `"id" = '${id}'`))[0]!;
    expect(row).toMatchObject({ status: "pending", attempts: 2 }); // intacto: no lo cerro el runner viejo
  }, 30_000);

  it("el tope de `maxRuntimeMs` corta a un handler colgado aunque renueve: HandlerTimeout, signal abortada, intento reprogramado", async () => {
    const id = await enqueueOne("stuck:1");
    let signal: AbortSignal | undefined;
    const registry = new HandlerRegistry().register(
      "email",
      (job) => {
        signal = job.signal;
        return new Promise<void>(() => undefined); // nunca termina
      },
      { longRunning: { maxRuntimeMs: 700 } },
    );
    const summary = await runner(registry).runOnce(clock, { ...only() });
    expect(summary).toMatchObject({ claimed: 1, retried: 1, done: 0 });
    expect(signal?.aborted).toBe(true);
    const row = (await outboxRows(migrator, `"id" = '${id}'`))[0]!;
    expect(row).toMatchObject({ status: "pending", attempts: 1 });
    expect(row.lastError).toMatch(/HandlerTimeout/);
  }, 30_000);

  it("maxRuntimeMs invalido se rechaza al registrar", () => {
    const noop = () => Promise.resolve();
    expect(() =>
      new HandlerRegistry().register("email", noop, { longRunning: { maxRuntimeMs: 0 } }),
    ).toThrow(/maxRuntimeMs/);
    expect(() =>
      new HandlerRegistry().register("email", noop, { longRunning: { maxRuntimeMs: Number.NaN } }),
    ).toThrow(/maxRuntimeMs/);
  });
});
