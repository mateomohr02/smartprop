import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FakeIndexProvider,
  addDays,
  type IndexProvider,
} from "../../src/integrations/index-provider/index.js";
import { OutboxJobModel } from "../../src/db/models/outbox-job.model.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import {
  ICL_OVERLAP_DAYS,
  missingIndexValues,
  runIndexSync,
} from "../../src/worker/jobs/index-sync.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

/**
 * `index-sync` (GM3-03, L16-01..03, SEC-33, O-35) contra un Postgres real con RLS: el job corre con el rol `app` y
 * `app.role = 'system'`, sin tenant. El proveedor es el falso (ninguna prueba toca la red).
 */
describe("index-sync · IndexValue con system (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let appSequelize: Sequelize;
  let superadminId: string;

  const TODAY = "2026-11-27";
  const clock = new FakeClock("2026-11-27T15:00:00Z");

  interface Row {
    series: string;
    valueDate: string;
    valueE6: string;
    source: string;
    loadedBy: string | null;
    updatedAt: Date;
  }
  const rows = async (series?: string): Promise<Row[]> =>
    (
      await migrator.query<Row>(
        `SELECT "series", "valueDate"::text AS "valueDate", "valueE6"::text AS "valueE6", "source",
                "loadedBy"::text AS "loadedBy", "updatedAt"
           FROM "IndexValue" WHERE ($1::text IS NULL OR "series" = $1) ORDER BY "series", "valueDate"`,
        [series ?? null],
      )
    ).rows;

  const manual = (series: string, valueDate: string, valueE6: bigint): Promise<unknown> =>
    migrator.query(
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source","loadedBy") VALUES ($1,$2,$3,'manual',$4)`,
      [series, valueDate, valueE6.toString(), superadminId],
    );

  const logs: Array<{ level: string; obj: Record<string, unknown>; msg: string }> = [];
  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "info", obj, msg }),
    warn: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "warn", obj, msg }),
    error: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "error", obj, msg }),
  };

  const run = (providers: { icl?: IndexProvider; ipc?: IndexProvider }, watch = {}) =>
    runIndexSync({ sequelize: appSequelize, providers, logger, watch }, clock);

  /** ICL de una semana, mas el IPC de tres meses. */
  const seeded = (): FakeIndexProvider => {
    const fake = new FakeIndexProvider();
    for (let i = 0; i < 8; i += 1) {
      fake.set("icl", addDays("2026-11-20", i), 17_000_000n + BigInt(i) * 10_000n);
    }
    fake.set("ipc", "2026-08-01", 90_000_000_000n);
    fake.set("ipc", "2026-09-01", 91_000_000_000n);
    fake.set("ipc", "2026-10-01", 92_000_000_000n);
    return fake;
  };

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    appSequelize = connectSequelize(pg.appUri);
    OutboxJobModel.initModel(appSequelize);
    superadminId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
         VALUES (NULL,'superadmin','root-idx@example.com','root-idx@example.com','Superadmin','hash-de-prueba','enc:totp')
         RETURNING "id"`,
      )
    ).rows[0]!.id;
  }, 240_000);

  afterAll(async () => {
    await appSequelize?.close();
    await migrator?.end();
    await pg?.stop();
  });

  beforeEach(async () => {
    await migrator.query(`DELETE FROM "IndexValue"`);
    logs.length = 0;
  });

  it("L16-01 · trae ICL e IPC: valores del proveedor, sin loadedBy, con el nivel exacto", async () => {
    const summary = await run({ icl: seeded(), ipc: seeded() });
    expect(summary.today).toBe(TODAY);
    expect(summary.series.icl).toMatchObject({
      status: "ok",
      fetched: 8,
      inserted: 8,
      skippedFuture: 0,
    });
    expect(summary.series.ipc).toMatchObject({ status: "ok", fetched: 3, inserted: 3 });
    const icl = await rows("icl");
    expect(icl).toHaveLength(8);
    expect(icl[0]).toMatchObject({
      valueDate: "2026-11-20",
      valueE6: "17000000",
      source: "provider",
      loadedBy: null,
    });
    const ipc = await rows("ipc");
    expect(ipc.map((r) => [r.valueDate, r.valueE6])).toEqual([
      ["2026-08-01", "90000000000"],
      ["2026-09-01", "91000000000"],
      ["2026-10-01", "92000000000"],
    ]);
  });

  it("idempotente: una segunda pasada no escribe nada (ni toca updatedAt)", async () => {
    const fake = seeded();
    await run({ icl: fake, ipc: fake });
    const before = await rows();
    const again = await run({ icl: fake, ipc: fake });
    expect(again.series.icl).toMatchObject({ inserted: 0, updated: 0, unchanged: 8 });
    expect(again.series.ipc).toMatchObject({ inserted: 0, updated: 0, unchanged: 3 });
    expect(await rows()).toEqual(before);
  });

  it("trae solo lo nuevo: pide desde el ultimo valor menos el solape y no guarda el futuro", async () => {
    const fake = seeded();
    fake.remove("icl", "2026-11-26").remove("icl", "2026-11-27");
    await run({ icl: fake });
    expect(fake.calls[0]!.range.from).toBe(addDays(TODAY, -120));
    fake.calls.length = 0;
    fake.set("icl", "2026-11-26", 17_300_000n);
    fake.set("icl", "2026-11-28", 17_500_000n); // futuro: hoy es el 27
    const next = await run({ icl: fake });
    expect(fake.calls[0]!.range).toEqual({
      from: addDays("2026-11-25", -ICL_OVERLAP_DAYS),
      to: TODAY,
    });
    expect(next.series.icl).toMatchObject({ inserted: 1, skippedFuture: 0, unchanged: 6 });
    expect((await rows("icl")).map((r) => r.valueDate)).not.toContain("2026-11-28");
  });

  it("una fecha posterior a hoy que el proveedor devuelva de mas no se guarda", async () => {
    const ignoresRange: IndexProvider = {
      fetch: () =>
        Promise.resolve([
          { series: "icl", valueDate: "2026-11-27", valueE6: 17_000_000n },
          { series: "icl", valueDate: "2026-11-28", valueE6: 17_100_000n },
        ]),
    };
    const summary = await run({ icl: ignoresRange });
    expect(summary.series.icl).toMatchObject({ inserted: 1, skippedFuture: 1 });
    expect((await rows("icl")).map((r) => r.valueDate)).toEqual(["2026-11-27"]);
  });

  it("solo se guarda lo del rango pedido: historia que el proveedor devuelva de mas no se cuela sin pasar por el tope de revision", async () => {
    // Un valor del proveedor ya guardado, ANTERIOR al rango que pide el job (ultimo valor - 7 dias).
    await migrator.query(
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source")
       VALUES ('icl','2026-11-05',17000000,'provider'),('icl','2026-11-27',17050000,'provider')`,
    );
    const ignoresRange: IndexProvider = {
      fetch: () =>
        Promise.resolve([
          { series: "icl", valueDate: "2026-11-05", valueE6: 18_000_000n }, // +5,9 %: una revision sin tope
          { series: "icl", valueDate: "2026-11-01", valueE6: 17_000_000n }, // historia que no estaba
          { series: "icl", valueDate: "2026-11-27", valueE6: 17_050_000n },
        ]),
    };
    const summary = await run({ icl: ignoresRange });
    expect(summary.series.icl).toMatchObject({
      status: "ok",
      skippedOutOfRange: 2,
      inserted: 0,
      updated: 0,
    });
    expect((await rows("icl")).map((r) => [r.valueDate, r.valueE6])).toEqual([
      ["2026-11-05", "17000000"],
      ["2026-11-27", "17050000"],
    ]);
  });

  it("L16-03 · un valor manual no lo pisa el proveedor; el resto de la serie si se guarda", async () => {
    // Con un nivel realista (O-41): uno de 99.000.000 seria un salto de 480 % contra sus vecinos y el lote se rechazaria.
    await manual("icl", "2026-11-22", 17_025_000n);
    const summary = await run({ icl: seeded() });
    expect(summary.series.icl).toMatchObject({ inserted: 7, skippedManual: 1 });
    const row = (await rows("icl")).find((r) => r.valueDate === "2026-11-22")!;
    expect(row).toMatchObject({ source: "manual", valueE6: "17025000", loadedBy: superadminId });
    // Y en pasadas siguientes tampoco.
    await run({ icl: seeded() });
    expect((await rows("icl")).find((r) => r.valueDate === "2026-11-22")!.valueE6).toBe("17025000");
  });

  it("el UPSERT tiene su propia defensa: ON CONFLICT ... WHERE source = 'provider' no pisa un manual", async () => {
    await manual("icl", "2026-11-22", 99_000_000n);
    await appSequelize.transaction(async (transaction) => {
      await appSequelize.query(`SELECT set_config('app.role','system',true)`, { transaction });
      await appSequelize.query(
        `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('icl','2026-11-22',1,'provider')
         ON CONFLICT ("series","valueDate") DO UPDATE SET "valueE6" = EXCLUDED."valueE6"
           WHERE "IndexValue"."source" = 'provider'`,
        { transaction },
      );
    });
    expect((await rows("icl"))[0]).toMatchObject({ source: "manual", valueE6: "99000000" });
  });

  it("si la fuente revisa un valor del proveedor, se actualiza y se deja constancia", async () => {
    const fake = seeded();
    await run({ icl: fake });
    // O-41: una revision real es de decimas de punto (aca 0,01 %); una de mas de 1 % se rechaza (ver el bloque de plausibilidad).
    fake.set("icl", "2026-11-21", 17_012_000n);
    const summary = await run({ icl: fake });
    expect(summary.series.icl).toMatchObject({ updated: 1, inserted: 0 });
    expect((await rows("icl")).find((r) => r.valueDate === "2026-11-21")!.valueE6).toBe("17012000");
    expect(logs.some((l) => l.level === "warn" && l.msg.includes("reviso"))).toBe(true);
  });

  it("L16-02 · el proveedor no responde: no escribe nada, no inventa, y la otra serie sigue", async () => {
    const down = new FakeIndexProvider();
    down.failWith = "unavailable";
    const summary = await run({ icl: down, ipc: seeded() });
    expect(summary.series.icl).toMatchObject({ status: "unavailable", fetched: 0, inserted: 0 });
    expect(summary.series.ipc.status).toBe("ok");
    expect(await rows("icl")).toEqual([]);
    expect(summary.missing.some((m) => m.series === "icl")).toBe(true);
    // Al dia siguiente (otra pasada) vuelve y completa.
    const recovered = await run({ icl: seeded() });
    expect(recovered.series.icl.status).toBe("ok");
    expect(await rows("icl")).toHaveLength(8);
  });

  it("respuesta invalida: invalid_response; un lote con una observacion invalida no guarda NADA", async () => {
    const garbage = new FakeIndexProvider();
    garbage.failWith = "invalid_response";
    expect((await run({ icl: garbage })).series.icl.status).toBe("invalid_response");

    const bad = seeded();
    bad.returnInvalidValue = true;
    expect((await run({ icl: bad })).series.icl.status).toBe("invalid_response");

    const wrongSeries: IndexProvider = {
      fetch: () =>
        Promise.resolve([{ series: "ipc", valueDate: "2026-11-01", valueE6: 1_000_000n }]),
    };
    expect((await run({ icl: wrongSeries })).series.icl.status).toBe("invalid_response");

    const repeated: IndexProvider = {
      fetch: () =>
        Promise.resolve([
          { series: "icl", valueDate: "2026-11-20", valueE6: 1_000_000n },
          { series: "icl", valueDate: "2026-11-20", valueE6: 2_000_000n },
        ]),
    };
    expect((await run({ icl: repeated })).series.icl.status).toBe("invalid_response");

    const ipcNotFirst: IndexProvider = {
      fetch: () =>
        Promise.resolve([{ series: "ipc", valueDate: "2026-10-15", valueE6: 1_000_000n }]),
    };
    expect((await run({ ipc: ipcNotFirst })).series.ipc.status).toBe("invalid_response");
    expect(await rows()).toEqual([]);
  });

  it("un fallo inesperado de un proveedor no corta la otra serie ni filtra datos al log", async () => {
    const boom: IndexProvider = {
      fetch: vi.fn().mockRejectedValue(new Error("SECRETO https://fuente.example.test")),
    };
    const summary = await run({ icl: boom, ipc: seeded() });
    expect(summary.series.icl.status).toBe("error");
    expect(summary.series.ipc.status).toBe("ok");
    expect(JSON.stringify(logs)).not.toContain("SECRETO");
  });

  it("sin proveedores configurados: no corre ninguna serie y no falla", async () => {
    const summary = await run({});
    expect(summary.series.icl.status).toBe("not_configured");
    expect(summary.series.ipc.status).toBe("not_configured");
    expect(await rows()).toEqual([]);
  });

  it("solo una serie configurada: la otra queda sin tocar", async () => {
    const summary = await run({ ipc: seeded() });
    expect(summary.series.icl.status).toBe("not_configured");
    expect(summary.series.ipc.status).toBe("ok");
  });

  it("el dia del job es el de Buenos Aires, no el UTC", async () => {
    const late = new FakeClock("2026-11-28T01:30:00Z"); // 22:30 del 27 en Argentina
    const summary = await runIndexSync(
      { sequelize: appSequelize, providers: { icl: seeded() } },
      late,
    );
    expect(summary.today).toBe("2026-11-27");
  });

  it("el rol `app` no puede borrar ni siquiera con system (el job solo inserta o actualiza)", async () => {
    await run({ icl: seeded() });
    await expect(
      appSequelize.transaction(async (transaction) => {
        await appSequelize.query(`SELECT set_config('app.role','system',true)`, { transaction });
        await appSequelize.query(`DELETE FROM "IndexValue"`, { transaction });
      }),
    ).rejects.toThrow();
    expect(await rows("icl")).toHaveLength(8);
  });

  describe("missingIndexValues (O-35)", () => {
    const miss = (today: string, options = {}) =>
      missingIndexValues(appSequelize, today, options).then((list) =>
        list.map((m) => `${m.series}:${m.valueDate}`),
      );

    it("ICL: el dia D falta recien cuando paso D+3", async () => {
      // Hoy 2026-11-27: vencen los dias <= 2026-11-23.
      const only = { series: ["icl"] as const, iclLookbackDays: 3 };
      expect(await miss(TODAY, only)).toEqual([
        "icl:2026-11-21",
        "icl:2026-11-22",
        "icl:2026-11-23",
      ]);
      await manual("icl", "2026-11-22", 17_000_000n); // un manual cuenta como presente
      expect(await miss(TODAY, only)).toEqual(["icl:2026-11-21", "icl:2026-11-23"]);
      // El dia 23 vence recien el 27 (D+3 = 26 -> falta desde el 27): ayer, no.
      expect(await miss("2026-11-26", only)).not.toContain("icl:2026-11-23");
    });

    it("IPC: el mes M falta recien despues del 20 de M+1 (cruce de anio)", async () => {
      const only = { series: ["ipc"] as const, ipcLookbackMonths: 2 };
      expect(await miss("2026-12-20", only)).toEqual(["ipc:2026-09-01", "ipc:2026-10-01"]);
      expect(await miss("2026-12-21", only)).toEqual(["ipc:2026-10-01", "ipc:2026-11-01"]);
      expect(await miss("2027-01-20", only)).toEqual(["ipc:2026-10-01", "ipc:2026-11-01"]);
      expect(await miss("2027-01-21", only)).toEqual(["ipc:2026-11-01", "ipc:2026-12-01"]);
      await migrator.query(
        `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('ipc','2026-11-01',1000000,'provider')`,
      );
      expect(await miss("2027-01-21", only)).toEqual(["ipc:2026-12-01"]);
    });

    it("bisiesto: el ICL del 27/02/2028 se espera hasta el 01/03; el del 27/02/2027, hasta el 02/03", async () => {
      const only = { series: ["icl"] as const, iclLookbackDays: 1 };
      expect(await miss("2028-03-01", only)).toEqual(["icl:2028-02-26"]);
      expect(await miss("2028-03-02", only)).toEqual(["icl:2028-02-27"]);
      expect(await miss("2027-03-02", only)).toEqual(["icl:2027-02-26"]);
      expect(await miss("2027-03-03", only)).toEqual(["icl:2027-02-27"]);
    });

    it("la corrida del job lo devuelve (constancia para GM3-06) con los dias vencidos", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      const summary = await run({ icl: fake, ipc: fake }, { series: ["icl"], iclLookbackDays: 7 });
      expect(summary.missing).toContainEqual({
        series: "icl",
        valueDate: "2026-11-22",
        expectedBy: "2026-11-25",
        overdueDays: 2,
      });
      expect(summary.missing.every((m) => m.series === "icl")).toBe(true);
      expect(logs.some((l) => l.msg.includes("sin cargar"))).toBe(true);
      // Se carga el faltante a mano y deja de figurar.
      await manual("icl", "2026-11-22", 17_100_000n);
      const after = await missingIndexValues(appSequelize, TODAY, {
        series: ["icl"],
        iclLookbackDays: 7,
      });
      expect(after.map((m) => m.valueDate)).not.toContain("2026-11-22");
    });
  });
  describe("plausibilidad del lote (O-41)", () => {
    interface JobRow {
      tenantId: string | null;
      type: string;
      payload: Record<string, unknown>;
      idempotencyKey: string;
    }
    const suspectJobs = async (): Promise<JobRow[]> =>
      (
        await migrator.query<JobRow>(
          `SELECT "tenantId", "type", "payload", "idempotencyKey" FROM "OutboxJob"
            WHERE "idempotencyKey" LIKE '%index-suspect:%' ORDER BY "idempotencyKey"`,
        )
      ).rows;
    const valueOf = async (series: string, date: string): Promise<string | undefined> =>
      (await rows(series)).find((r) => r.valueDate === date)?.valueE6;

    beforeEach(async () => {
      await migrator.query(`DELETE FROM "OutboxJob"`);
    });

    it("una revision del 0,5 % se acepta y avisa al superadmin (admin_alert global, solo la serie)", async () => {
      const fake = seeded();
      await run({ icl: fake });
      fake.set("icl", "2026-11-21", 17_095_050n); // 17.010.000 + 0,5 %
      const summary = await run({ icl: fake });
      expect(summary.series.icl).toMatchObject({ status: "ok", updated: 1, inserted: 0 });
      expect(await valueOf("icl", "2026-11-21")).toBe("17095050");
      expect(await suspectJobs()).toEqual([
        {
          tenantId: null,
          type: "admin_alert",
          payload: { template: "index_value_suspect", kind: "icl" },
          idempotencyKey: "global:index-suspect:icl:2026-11-27:notify-admin",
        },
      ]);
      // Idempotente por serie y dia.
      await run({ icl: fake });
      expect(await suspectJobs()).toHaveLength(1);
    });

    it("una revision del 2 % se rechaza: invalid_response, NADA del lote se guarda y avisa", async () => {
      const fake = seeded();
      await run({ icl: fake });
      fake.set("icl", "2026-11-21", 17_350_200n); // 17.010.000 + 2 %
      fake.set("icl", "2026-11-22", 17_021_000n); // una revision aceptable en el mismo lote: tampoco se guarda
      const summary = await run({ icl: fake });
      expect(summary.series.icl).toMatchObject({
        status: "invalid_response",
        updated: 0,
        inserted: 0,
      });
      expect(await valueOf("icl", "2026-11-21")).toBe("17010000");
      expect(await valueOf("icl", "2026-11-22")).toBe("17020000");
      const jobs = await suspectJobs();
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        tenantId: null,
        type: "admin_alert",
        payload: { template: "index_value_suspect", kind: "icl" },
      });
      await run({ icl: fake });
      expect(await suspectJobs()).toHaveLength(1);
    });

    it("un salto del IPC del 30 % se rechaza; uno del 25 % (limite) se acepta sin aviso", async () => {
      const fake = seeded();
      await run({ ipc: fake });
      fake.set("ipc", "2026-11-01", 119_600_000_000n); // 92.000.000.000 + 30 %
      const rejected = await run({ ipc: fake });
      expect(rejected.series.ipc.status).toBe("invalid_response");
      expect(await valueOf("ipc", "2026-11-01")).toBeUndefined();
      expect(await suspectJobs()).toHaveLength(1);

      await migrator.query(`DELETE FROM "OutboxJob"`);
      fake.set("ipc", "2026-11-01", 115_000_000_000n); // +25 % exacto
      const accepted = await run({ ipc: fake });
      expect(accepted.series.ipc).toMatchObject({ status: "ok", inserted: 1 });
      expect(await valueOf("ipc", "2026-11-01")).toBe("115000000000");
      expect(await suspectJobs()).toEqual([]);
    });

    it("un salto del ICL del 3 % se rechaza; uno del 1,5 % se acepta sin aviso", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-27");
      await run({ icl: fake });
      fake.set("icl", "2026-11-27", 17_571_800n); // 17.060.000 + 3 %
      const rejected = await run({ icl: fake });
      expect(rejected.series.icl).toMatchObject({ status: "invalid_response", inserted: 0 });
      expect(await valueOf("icl", "2026-11-27")).toBeUndefined();
      expect(await suspectJobs()).toHaveLength(1);

      await migrator.query(`DELETE FROM "OutboxJob"`);
      fake.set("icl", "2026-11-27", 17_315_900n); // +1,5 %
      const accepted = await run({ icl: fake });
      expect(accepted.series.icl).toMatchObject({ status: "ok", inserted: 1 });
      expect(await valueOf("icl", "2026-11-27")).toBe("17315900");
      expect(await suspectJobs()).toEqual([]);
    });

    it("en una carga inicial (base vacia) un salto dentro del propio lote tambien se rechaza", async () => {
      const fake = new FakeIndexProvider();
      fake.set("icl", "2026-11-26", 17_000_000n);
      fake.set("icl", "2026-11-27", 17_400_000n); // +2,35 %
      const summary = await run({ icl: fake });
      expect(summary.series.icl.status).toBe("invalid_response");
      expect(await rows("icl")).toEqual([]);
      expect(await suspectJobs()).toHaveLength(1);
    });

    it("un valor manual vecino es la referencia del salto y no se toca", async () => {
      await manual("icl", "2026-11-26", 17_000_000n);
      const fake = new FakeIndexProvider();
      fake.set("icl", "2026-11-27", 17_600_000n); // +3,5 % del manual
      const summary = await run({ icl: fake });
      expect(summary.series.icl.status).toBe("invalid_response");
      expect((await rows("icl")).map((r) => r.source)).toEqual(["manual"]);
    });
  });

  describe("aviso al superadmin de un indice faltante (O-38)", () => {
    // Con 3 dias de ventana, hoy (2026-11-27) solo vencen el 21, 22 y 23: el resto de la semana sembrada esta cargado.
    const WATCH = { series: ["icl"] as const, iclLookbackDays: 3 };

    interface JobRow {
      tenantId: string | null;
      type: string;
      status: string;
      payload: Record<string, unknown>;
      idempotencyKey: string;
    }
    const jobs = async (): Promise<JobRow[]> =>
      (
        await migrator.query<JobRow>(
          `SELECT "tenantId", "type", "status", "payload", "idempotencyKey" FROM "OutboxJob"
            WHERE "idempotencyKey" LIKE '%index-missing:%' ORDER BY "idempotencyKey"`,
        )
      ).rows;

    beforeEach(async () => {
      await migrator.query(`DELETE FROM "OutboxJob"`);
    });

    it("un valor vencido encola UN admin_alert global, con la serie y sin ningun dato de tenant", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      await run({ icl: fake }, WATCH);
      expect(await jobs()).toEqual([
        {
          tenantId: null,
          type: "admin_alert",
          status: "pending",
          payload: { template: "index_value_missing", kind: "icl" },
          idempotencyKey: "global:index-missing:icl:2026-11-27:notify-admin",
        },
      ]);
    });

    it("correr el job de nuevo el mismo dia con el valor todavia faltando NO repite el aviso", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      await run({ icl: fake }, WATCH);
      await run({ icl: fake }, WATCH);
      await run({ icl: fake }, WATCH);
      expect(await jobs()).toHaveLength(1);
    });

    it("varios valores faltantes de una serie: UN solo aviso por dia (no uno por valor); cada serie tiene el suyo", async () => {
      // Instalacion nueva: nada cargado y un proveedor que no devuelve nada util (ventana de 3 dias = 3 valores vencidos).
      const empty = new FakeIndexProvider();
      const summary = await run({ icl: empty }, WATCH);
      expect(summary.missing.filter((m) => m.series === "icl").length).toBeGreaterThanOrEqual(3);
      expect((await jobs()).map((j) => j.idempotencyKey)).toEqual([
        "global:index-missing:icl:2026-11-27:notify-admin",
      ]);
      await run(
        { ipc: new FakeIndexProvider() },
        { series: ["ipc"] as const, ipcLookbackMonths: 2 },
      );
      const all = await jobs();
      expect(all.map((j) => j.idempotencyKey)).toEqual([
        "global:index-missing:icl:2026-11-27:notify-admin",
        "global:index-missing:ipc:2026-11-27:notify-admin",
      ]);
      expect(all.find((j) => j.idempotencyKey.includes(":ipc:"))!.payload).toEqual({
        template: "index_value_missing",
        kind: "ipc",
      });
    });

    it("si siguen faltando, vuelve a avisar al dia siguiente (de Buenos Aires), una sola vez", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      await run({ icl: fake }, WATCH);
      clock.set("2026-11-28T15:00:00Z");
      try {
        await run({ icl: fake }, WATCH);
        await run({ icl: fake }, WATCH);
      } finally {
        clock.set("2026-11-27T15:00:00Z");
      }
      expect((await jobs()).map((j) => j.idempotencyKey)).toEqual([
        "global:index-missing:icl:2026-11-27:notify-admin",
        "global:index-missing:icl:2026-11-28:notify-admin",
      ]);
    });

    it("sin valores vencidos no se encola nada; cargar el faltante a mano frena los avisos nuevos", async () => {
      await run({ icl: seeded() }, WATCH);
      expect(await jobs()).toEqual([]);
      await migrator.query(
        `DELETE FROM "IndexValue" WHERE "series" = 'icl' AND "valueDate" = '2026-11-22'`,
      );
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      await run({ icl: fake }, WATCH);
      expect(await jobs()).toHaveLength(1);
      await manual("icl", "2026-11-22", 17_100_000n);
      clock.set("2026-11-28T15:00:00Z");
      try {
        await run({ icl: fake }, WATCH);
      } finally {
        clock.set("2026-11-27T15:00:00Z");
      }
      expect(await jobs()).toHaveLength(1);
    });

    it("el aviso no lleva datos de tenants: el job es global y el payload solo tiene etiquetas", async () => {
      const fake = seeded();
      fake.remove("icl", "2026-11-22");
      await run({ icl: fake }, WATCH);
      for (const job of await jobs()) {
        expect(job.tenantId).toBeNull();
        expect(Object.keys(job.payload).sort()).toEqual(["kind", "template"]);
      }
    });
  });
});
