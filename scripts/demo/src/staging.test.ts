import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoError } from "./config.js";
import { createHmac } from "node:crypto";
import { totp } from "./crypto.js";

interface Recorded {
  sql: string;
  params: unknown[];
}
const calls: Recorded[] = [];
const fakeDb = {
  /** Cuantas filas devuelve el INSERT del superadmin (1 = creado, 0 = ya existia). */
  superadminInserted: 1,
  listings: 0,
  /** Lo que contesta la comprobacion del destino (`assertStagingDatabase`). */
  identity: { user: "migrator", database: "railway", hasTenant: true },
  /** Filas que actualiza el UPDATE de la contrasena del superadmin (0 = no existe). */
  superadminRows: 1,
  sessions: 3,
  /** Hace fallar la N-esima actualizacion de un hash del dueno (1 = la primera). */
  failOwnerUpdate: 0,
  ownerUpdates: 0,
  /** Hace fallar el UPDATE de `RefreshToken`. */
  failRefreshUpdate: false,
  /** Se llama justo antes de cada actualizacion del hash del dueno (para mirar el estado en ese instante). */
  onOwnerUpdate: undefined as undefined | ((n: number) => void),
  /** Publicaciones por tenant (`id`); sin entrada vale `listings`. */
  listingsByTenant: new Map<string, number>(),
  /** Los `Tenant` que existen en la base falsa: `id -> { domain, siteUrl }`. El INSERT no pisa; el UPDATE converge. */
  tenants: new Map<string, { domain: string | null; siteUrl: string | null }>(),
};

vi.mock("pg", () => {
  class Client {
    async connect(): Promise<void> {}
    async end(): Promise<void> {}
    async query(
      sql: string,
      params: unknown[] = [],
    ): Promise<{ rows: unknown[]; rowCount: number }> {
      calls.push({ sql, params });
      if (sql.includes("current_user AS")) return { rows: [fakeDb.identity], rowCount: 1 };
      if (sql.includes(`INSERT INTO "User"`) && sql.includes("'superadmin'")) {
        return { rows: [{ id: "x" }], rowCount: fakeDb.superadminInserted };
      }
      if (sql.includes(`UPDATE "User" SET "passwordHash"`) && sql.includes("'owner'")) {
        fakeDb.ownerUpdates += 1;
        fakeDb.onOwnerUpdate?.(fakeDb.ownerUpdates);
        if (fakeDb.failOwnerUpdate === fakeDb.ownerUpdates) throw new Error("fallo simulado");
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes(`UPDATE "User" SET "passwordHash"`) && sql.includes("'superadmin'")) {
        return {
          rows: fakeDb.superadminRows > 0 ? [{ id: "sa-id" }] : [],
          rowCount: fakeDb.superadminRows,
        };
      }
      if (sql.includes(`UPDATE "RefreshToken"`)) {
        if (fakeDb.failRefreshUpdate) throw new Error("fallo simulado");
        return { rows: [], rowCount: fakeDb.sessions };
      }
      if (sql.includes("GROUP BY")) {
        return { rows: [{ key: "x", n: "1", usable: "1" }], rowCount: 1 };
      }
      if (sql.includes(`AS "listings"`)) {
        return {
          rows: [{ listings: "10", published: "10", leads: "5", metrics: "14" }],
          rowCount: 1,
        };
      }
      if (sql.includes(`INSERT INTO "Tenant"`)) {
        const id = params[0] as string;
        // `ON CONFLICT ("id") DO NOTHING`: un tenant que ya existe no se pisa.
        if (!fakeDb.tenants.has(id))
          fakeDb.tenants.set(id, { domain: params[3] as string, siteUrl: params[8] as string });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes(`UPDATE "Tenant" SET "domain"`)) {
        const row = fakeDb.tenants.get(params[0] as string);
        if (!row || (row.domain === params[1] && row.siteUrl === params[2]))
          return { rows: [], rowCount: 0 };
        fakeDb.tenants.set(params[0] as string, {
          domain: params[1] as string,
          siteUrl: params[2] as string,
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes(`SELECT count(*) AS n FROM "Tenant"`)) {
        return { rows: [{ n: fakeDb.tenants.has(params[0] as string) ? "1" : "0" }], rowCount: 1 };
      }
      if (sql.includes(`SELECT count(*) AS n FROM "Listing"`)) {
        const own = fakeDb.listingsByTenant.get(params[0] as string);
        return { rows: [{ n: String(own ?? fakeDb.listings) }], rowCount: 1 };
      }
      if (sql.includes("count(*) AS n")) return { rows: [{ n: "1" }], rowCount: 1 };
      if (sql.includes(`FROM "Plan"`)) {
        return { rows: [{ id: "plan-id", priceAmount: 222_200 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }
  }
  return { default: { Client } };
});

/** Llama al `seedMetrics` real (contra la base falsa) y deja registrado con que tenant y escala se lo llamo. */
const metricsSpy = vi.hoisted(() => vi.fn());
vi.mock("./seed-db.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const realSeedMetrics = actual["seedMetrics"] as (...args: unknown[]) => Promise<void>;
  return {
    ...actual,
    seedMetrics: (...args: unknown[]) => {
      metricsSpy(args[1], args[3]);
      return realSeedMetrics(...args);
    },
  };
});

const seedContent = vi.fn();
const seedPublicContent = vi.fn();
vi.mock("./seed-api.js", () => ({
  seedSmartpropContent: (...args: unknown[]) => seedContent(...args) as Promise<string[]>,
  seedSmartpropLeads: vi.fn(async () => 5),
  seedPublicDemoContent: (...args: unknown[]) => seedPublicContent(...args) as Promise<string[]>,
}));

const {
  resolveStagingConfig,
  resolveStagingDatabase,
  seedStaging,
  setSuperadminPassword,
  SUPERADMIN_PASSWORD_SET_ACTION,
  stagingStatus,
  stagingTotpCode,
  stagingTotpSetup,
  stagingStateKey,
  loadStagingState,
  newStagingState,
  superadminCounterKeys,
  hashRateLimitKey,
  normalizeEmailKey,
  RATE_LIMIT_SCOPES,
} = await import("./staging.js");
const { saveStagingState, STAGING_API_ORIGIN, STAGING_SITE_DOMAINS, stagingSiteUrl } =
  await import("./staging.js");
const { STAGING_RAILWAY_PROJECT_ID } = await import("../staging-guard.mjs");

const SUPERADMIN = "superadmin-real@example.org";
const OWNER = "owner-real@example.org";
const KEY = Buffer.alloc(32, 7).toString("base64");
const STATE_KEY = Buffer.alloc(32, 9).toString("base64");
const SALT = "sal-de-prueba-de-16-o-mas";
const MARKER = `${STAGING_RAILWAY_PROJECT_ID}:railway`;
const baseEnv = {
  DEMO_TARGET: "staging",
  STAGING_DATABASE_URL: "postgresql://migrator:clave-secreta@viaduct-1.proxy.rlwy.net:1234/railway",
  STAGING_DB_MARKER: MARKER,
  DATA_ENCRYPTION_KEY: KEY,
  RATE_LIMIT_HASH_SALT: SALT,
  DEMO_SUPERADMIN_EMAIL: SUPERADMIN,
  DEMO_SMARTPROP_OWNER_EMAIL: OWNER,
  CLOUDINARY_CLOUD_NAME: "nube",
  CLOUDINARY_API_KEY: "clave",
  CLOUDINARY_API_SECRET: "secreto-cloudinary",
};

beforeEach(() => {
  // Hermetico: el cifrado del estado solo se prueba cuando el propio test pasa la clave.
  delete process.env["DEMO_STATE_KEY"];
  fakeDb.identity = { user: "migrator", database: "railway", hasTenant: true };
  fakeDb.superadminRows = 1;
  fakeDb.sessions = 3;
  fakeDb.failOwnerUpdate = 0;
  fakeDb.ownerUpdates = 0;
  fakeDb.failRefreshUpdate = false;
  fakeDb.onOwnerUpdate = undefined;
  fakeDb.listingsByTenant.clear();
  fakeDb.tenants.clear();
});

describe("resolveStagingConfig: staging se declara de forma explicita", () => {
  it("se niega sin DEMO_TARGET=staging", () => {
    const { DEMO_TARGET: _target, ...env } = baseEnv;
    expect(() => resolveStagingConfig(env)).toThrow(/DEMO_TARGET=staging/);
    expect(() => resolveStagingConfig({ ...baseEnv, DEMO_TARGET: "production" })).toThrow(
      DemoError,
    );
  });

  it("acepta la configuracion completa", () => {
    const config = resolveStagingConfig(baseEnv);
    expect(config.apiUrl).toBe(STAGING_API_ORIGIN);
    expect(config.superadminEmail).toBe(SUPERADMIN);
    expect(config.ownerEmail).toBe(OWNER);
  });

  it("solo admite la API de staging", () => {
    expect(() =>
      resolveStagingConfig({ ...baseEnv, STAGING_API_URL: "https://api.smartbusiness.ar" }),
    ).toThrow(/STAGING_API_URL/);
    expect(() =>
      resolveStagingConfig({ ...baseEnv, STAGING_API_URL: "http://127.0.0.1:7100" }),
    ).toThrow(/STAGING_API_URL/);
  });

  it("lo que falta se nombra por variable y nunca se muestra un valor", () => {
    let message = "";
    try {
      resolveStagingConfig({
        ...baseEnv,
        DEMO_SUPERADMIN_EMAIL: "no-es-un-email",
        DATA_ENCRYPTION_KEY: "corta",
        CLOUDINARY_API_SECRET: "",
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/DEMO_SUPERADMIN_EMAIL/);
    expect(message).toMatch(/DATA_ENCRYPTION_KEY/);
    expect(message).toMatch(/CLOUDINARY/);
    for (const secret of ["no-es-un-email", "corta", "clave-secreta", OWNER]) {
      expect(message).not.toContain(secret);
    }
  });

  it("las dos direcciones tienen que ser distintas", () => {
    expect(() =>
      resolveStagingConfig({ ...baseEnv, DEMO_SMARTPROP_OWNER_EMAIL: SUPERADMIN }),
    ).toThrow(/DEMO_SMARTPROP_OWNER_EMAIL/);
  });
});

describe("destino de la base: se valida, no se acepta cualquier URL", () => {
  const withUrl = (url: string) => ({ ...baseEnv, STAGING_DATABASE_URL: url });

  it.each([
    "postgresql://migrator:clave-secreta@proxy.example:1234/railway",
    "postgresql://migrator:clave-secreta@db.example.com:5432/railway",
    "postgresql://migrator:clave-secreta@localhost:5432/railway",
    "postgresql://migrator:clave-secreta@10.0.0.5:5432/railway",
    "postgresql://migrator:clave-secreta@proxy.rlwy.net:1234/railway",
    "postgresql://migrator:clave-secreta@evilproxy.rlwy.net:1234/railway",
    "postgresql://migrator:clave-secreta@x.proxy.rlwy.net.evil.com:1234/railway",
    "postgresql://migrator:clave-secreta@postgres.railway.internal:5432/railway",
    "postgresql://migrator:clave-secreta@x.proxy.rlwy.net/railway",
    "https://x.proxy.rlwy.net:1234/railway",
    "no es una url",
  ])("rechaza un destino que no es el TCP proxy de Railway: %s", (url) => {
    for (const resolve of [resolveStagingConfig, resolveStagingDatabase]) {
      let message = "";
      try {
        resolve(withUrl(url));
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/STAGING_DATABASE_URL/);
      // El mensaje nombra la variable; nunca el host ni la clave.
      expect(message).not.toContain("clave-secreta");
      expect(message).not.toContain("evil");
      expect(message).not.toContain("example");
    }
  });

  it("acepta el host del proxy y devuelve el marcador ya validado", () => {
    const target = resolveStagingDatabase(baseEnv);
    expect(target.marker).toEqual({ projectId: STAGING_RAILWAY_PROJECT_ID, database: "railway" });
    expect(resolveStagingConfig(baseEnv).marker).toEqual(target.marker);
  });

  it("exige DEMO_TARGET=staging tambien para leer o cambiar la contrasena", () => {
    const { DEMO_TARGET: _target, ...env } = baseEnv;
    expect(() => resolveStagingDatabase(env)).toThrow(/DEMO_TARGET=staging/);
  });

  it("rechaza un marcador ausente, de otro proyecto o de otra base", () => {
    const { STAGING_DB_MARKER: _marker, ...withoutMarker } = baseEnv;
    expect(() => resolveStagingDatabase(withoutMarker)).toThrow(/STAGING_DB_MARKER/);
    const otherProject = "11111111-2222-3333-4444-555555555555:railway";
    expect(() => resolveStagingDatabase({ ...baseEnv, STAGING_DB_MARKER: otherProject })).toThrow(
      /STAGING_DB_MARKER/,
    );
    const otherDatabase = `${STAGING_RAILWAY_PROJECT_ID}:otra_base`;
    expect(() => resolveStagingConfig({ ...baseEnv, STAGING_DB_MARKER: otherDatabase })).toThrow(
      /STAGING_DB_MARKER/,
    );
    expect(() =>
      resolveStagingDatabase({ ...baseEnv, STAGING_DB_MARKER: "cualquier-cosa" }),
    ).toThrow(/STAGING_DB_MARKER/);
  });

  it("una sal de limite de intentos demasiado corta se rechaza por nombre", () => {
    expect(() => resolveStagingConfig({ ...baseEnv, RATE_LIMIT_HASH_SALT: "corta" })).toThrow(
      /RATE_LIMIT_HASH_SALT/,
    );
  });
});

describe("TOTP de staging", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "staging-test-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("el codigo sale del secreto guardado y la clave de la app usa un nombre generico", () => {
    const file = join(dir, "staging.json");
    const state = newStagingState();
    saveStagingState(state, file);
    const now = Date.UTC(2026, 10, 24, 12, 0, 0);
    expect(stagingTotpCode(file, now)).toBe(totp(state.superadmin.totpSecret, now));
    const setup = stagingTotpSetup(file);
    expect(setup.secret).toBe(state.superadmin.totpSecret);
    expect(setup.uri).toContain("superadmin");
    expect(setup.uri).not.toContain("@");
  });

  it("sin estado, explica que hay que correr el seed", () => {
    expect(() => stagingTotpCode(join(dir, "no-existe.json"))).toThrow(/staging-seed/);
  });
});

describe("seedStaging", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "staging-seed-"));
    file = join(dir, "staging.json");
    calls.length = 0;
    fakeDb.superadminInserted = 1;
    fakeDb.listings = 0;
    seedContent.mockReset();
    seedContent.mockResolvedValue(Array.from({ length: 10 }, (_, i) => `listing-${String(i)}`));
    seedPublicContent.mockReset();
    seedPublicContent.mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => `listing-${String(i)}`),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = () =>
    seedStaging(resolveStagingConfig(baseEnv), { stateFile: file, stateKey: undefined });
  /** Hashes que se escribieron al dueno de una inmobiliaria (por defecto el de SmartProp, que usa la direccion real). */
  const hashWrites = (ownerEmail: string = OWNER) =>
    calls
      .filter(
        (c) => c.sql.includes(`UPDATE "User" SET "passwordHash"`) && c.params[1] === ownerEmail,
      )
      .map((c) => c.params[2]);
  const COSTA_OWNER = "dueno@costa-norte.example.com";
  const ALTOS_OWNER = "dueno@altos-del-valle.example.com";
  const tenantInserts = () => calls.filter((c) => c.sql.includes(`INSERT INTO "Tenant"`));
  const tenantBySlug = (slug: string) => tenantInserts().find((c) => c.params[1] === slug);

  it("crea todo y deja el estado sin direcciones ni contrasenas", async () => {
    const result = await run();
    expect(result).toMatchObject({ superadmin: "creado", contentSeeded: true });
    const text = readFileSync(file, "utf8");
    for (const secret of [SUPERADMIN, OWNER, "clave-secreta", "secreto-cloudinary", KEY]) {
      expect(text).not.toContain(secret);
    }
    expect(JSON.parse(text)).toMatchObject({ target: "staging", steps: { content: true } });
  });

  it("las suscripciones no llevan id de Mercado Pago y cada sitio tiene su plantilla y su dominio por constante", async () => {
    await run();
    const subs = calls.filter((c) => c.sql.includes(`INSERT INTO "Subscription"`));
    expect(subs).toHaveLength(3);
    for (const sub of subs) {
      expect(sub.params[5]).toBeNull();
      expect(JSON.stringify(sub.params)).not.toContain("mpdemo");
    }
    expect(tenantInserts().map((c) => c.params[1])).toEqual([
      "demo-smartprop",
      "costa-norte",
      "altos-del-valle",
    ]);
    const sites = calls.filter((c) => c.sql.includes(`INSERT INTO "TenantSite" `));
    const templates = sites.map(
      (c) => (JSON.parse(c.params[1] as string) as { template?: string }).template,
    );
    expect(templates).toEqual(["classic", "editorial", "essential"]);
    // Una sola espera de bonificacion de configuracion por tenant.
    expect(calls.filter((c) => c.sql.includes(`INSERT INTO "Charge"`))).toHaveLength(3);
  });

  describe("dominios de los sitios (constantes en un solo lugar)", () => {
    it("son los de D44.3 (<slug>.demo.smartbusiness.ar) y siteUrl es https://<host>", () => {
      expect(STAGING_SITE_DOMAINS).toEqual({
        "demo-smartprop": "smartprop.demo.smartbusiness.ar",
        "costa-norte": "costa-norte.demo.smartbusiness.ar",
        "altos-del-valle": "altos-del-valle.demo.smartbusiness.ar",
      });
      expect(stagingSiteUrl("costa-norte")).toBe("https://costa-norte.demo.smartbusiness.ar");
    });

    it("cada tenant nuevo se crea con domain = host y siteUrl = https://host de su constante", async () => {
      await run();
      for (const slug of ["demo-smartprop", "costa-norte", "altos-del-valle"] as const) {
        const insert = tenantBySlug(slug);
        expect(insert?.params[3]).toBe(STAGING_SITE_DOMAINS[slug]);
        expect(insert?.params[8]).toBe(`https://${STAGING_SITE_DOMAINS[slug]}`);
      }
      // El formato lo admite la base: sin CHECK, solo el indice unico; y cumple el regex de host de `@smartprop/shared`.
      for (const host of Object.values(STAGING_SITE_DOMAINS))
        expect(host).toMatch(/^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/);
    });

    it("un tenant que ya existe con otro dominio converge al de la constante, con SET LOCAL de superadmin", async () => {
      await run();
      // Estado de ANTES del cambio de DNS: SmartProp ya existia en el dominio de demo propio y Costa Norte sin sitio.
      const smartpropId = tenantBySlug("demo-smartprop")?.params[0] as string;
      const costaId = tenantBySlug("costa-norte")?.params[0] as string;
      fakeDb.tenants.set(smartpropId, {
        domain: "smartprop.demo.smartbusiness.ar",
        siteUrl: "https://smartprop.demo.smartbusiness.ar",
      });
      fakeDb.tenants.set(costaId, { domain: null, siteUrl: null });
      calls.length = 0;
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 10;
      await run();
      expect(fakeDb.tenants.get(smartpropId)).toEqual({
        domain: STAGING_SITE_DOMAINS["demo-smartprop"],
        siteUrl: `https://${STAGING_SITE_DOMAINS["demo-smartprop"]}`,
      });
      expect(fakeDb.tenants.get(costaId)?.domain).toBe(STAGING_SITE_DOMAINS["costa-norte"]);
      const updates = calls.filter((c) => c.sql.includes(`UPDATE "Tenant" SET "domain"`));
      expect(updates).toHaveLength(3);
      // Solo cambia si es distinto (idempotente) y dentro de una transaccion con el rol de superadmin (trigger).
      expect(updates[0]?.sql).toMatch(/IS DISTINCT FROM/);
      const sqls = calls.map((c) => c.sql.trim());
      const first = calls.indexOf(updates[0]!);
      const begin = sqls.lastIndexOf("BEGIN", first);
      const setLocal = sqls.lastIndexOf("SET LOCAL app.role = 'superadmin'", first);
      expect(begin).toBeGreaterThan(-1);
      expect(setLocal).toBeGreaterThan(begin);
      expect(sqls.indexOf("COMMIT", first)).toBeGreaterThan(first);
      // Y no vuelve a escribir un dominio que ya converge: la tercera corrida no cambia nada.
      const third = await run();
      expect(third.demos.map((d) => d.domain)).toEqual(["sin cambios", "sin cambios"]);
    });

    it("informa que actualizo el dominio de las demos nuevas que ya existian", async () => {
      await run();
      const altosId = tenantBySlug("altos-del-valle")?.params[0] as string;
      fakeDb.tenants.set(altosId, {
        domain: "altos-del-valle-demo.vercel.app",
        siteUrl: "https://altos-del-valle.demo.smartbusiness.ar",
      });
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 10;
      const again = await run();
      expect(again.demos).toMatchObject([
        { slug: "costa-norte", domain: "sin cambios" },
        { slug: "altos-del-valle", tenant: "ya existia", domain: "actualizado" },
      ]);
    });
  });

  describe("Costa Norte y Altos del Valle", () => {
    it("se crean como premium con suscripcion activa sin id de MP y NO se marcan como bonificadas", async () => {
      const result = await run();
      expect(result.demos.map((d) => [d.slug, d.tenant, d.contentSeeded])).toEqual([
        ["costa-norte", "creada", true],
        ["altos-del-valle", "creada", true],
      ]);
      const plans = calls.filter((c) => c.sql.includes(`SELECT "id","priceAmount" FROM "Plan"`));
      expect(plans.map((c) => c.params[0])).toEqual(["premium", "premium", "premium"]);
      // D45.6: la unica marca es la de demo-smartprop; con otro slug `markComplimentary` ni siquiera escribe.
      const marks = calls.filter((c) => c.sql.includes(`"complimentaryReason"`));
      expect(marks).toHaveLength(1);
      expect(marks[0]?.params[2]).toBe("demo-smartprop");
      const costaId = tenantBySlug("costa-norte")?.params[0];
      const altosId = tenantBySlug("altos-del-valle")?.params[0];
      expect(marks.some((c) => c.params[0] === costaId || c.params[0] === altosId)).toBe(false);
    });

    it("el dueno y el agente usan direcciones derivadas y hash aleatorio que nadie conoce", async () => {
      await run();
      const users = calls.filter(
        (c) => c.sql.includes(`INSERT INTO "User"`) && !c.sql.includes("'superadmin'"),
      );
      expect(users.map((c) => [c.params[1], c.params[2]])).toEqual([
        ["owner", OWNER],
        ["agent", "agente@demo-smartprop.example.com"],
        ["owner", COSTA_OWNER],
        ["agent", "agente@costa-norte.example.com"],
        ["owner", ALTOS_OWNER],
        ["agent", "agente@altos-del-valle.example.com"],
      ]);
      const hashes = users.map((c) => c.params[4] as string);
      expect(hashes.every((h) => h.startsWith("$2"))).toBe(true);
      expect(new Set(hashes).size).toBe(6);
      // Nunca una direccion real (la del dueno de SmartProp) en las demos nuevas.
      expect(JSON.stringify(users.slice(2).map((c) => c.params))).not.toContain(OWNER);
    });

    it("el sitio lleva su logo (SVG de marca) y las claves del sitio nacen aleatorias y cifradas, distintas por tenant", async () => {
      await run();
      const sites = calls.filter((c) => c.sql.includes(`INSERT INTO "TenantSite" `));
      for (const site of sites.slice(1)) {
        const config = JSON.parse(site.params[1] as string) as {
          brand: { logo?: { light: { cloudinaryId: string } } };
        };
        expect(config.brand.logo?.light.cloudinaryId).toMatch(
          /^smartprop\/[0-9a-f-]{36}\/brand\/logo$/,
        );
      }
      const keys = tenantInserts().flatMap((c) => [c.params[6], c.params[7]] as string[]);
      expect(keys.every((k) => /^v1\./.test(k))).toBe(true);
      expect(new Set(keys).size).toBe(6);
    });

    it("el contenido se siembra por la API con fakesUrl vacio, Cloudinary real y el tenant correcto", async () => {
      await run();
      expect(seedPublicContent).toHaveBeenCalledTimes(2);
      const [costa, altos] = seedPublicContent.mock.calls.map(
        (c) =>
          c[0] as {
            tenant: string;
            tenantId: string;
            fakesUrl: string;
            apiUrl: string;
            password: string;
            accounts: { cloudinary?: unknown };
          },
      );
      expect(costa?.tenant).toBe("costa");
      expect(altos?.tenant).toBe("altos");
      expect(costa?.tenantId).toBe(tenantBySlug("costa-norte")?.params[0]);
      expect(altos?.tenantId).toBe(tenantBySlug("altos-del-valle")?.params[0]);
      for (const call of [costa, altos]) {
        expect(call?.fakesUrl).toBe("");
        expect(call?.apiUrl).toBe(STAGING_API_ORIGIN);
        expect(call?.accounts.cloudinary).toBeDefined();
        expect(call?.password.length).toBeGreaterThanOrEqual(32);
      }
      expect(costa?.password).not.toBe(altos?.password);
    });

    it("las metricas se siembran por tenant con la escala de la demo local (0.7, 0.8 y 0.6)", async () => {
      metricsSpy.mockClear();
      await run();
      expect(metricsSpy.mock.calls).toEqual([
        [tenantBySlug("demo-smartprop")?.params[0], 0.7],
        [tenantBySlug("costa-norte")?.params[0], 0.8],
        [tenantBySlug("altos-del-valle")?.params[0], 0.6],
      ]);
    });

    it("estado nuevo: los ids de los tenants nuevos y sus pasos quedan en staging.json, sin claves ni direcciones", async () => {
      await run();
      const text = readFileSync(file, "utf8");
      const state = JSON.parse(text) as {
        demos: Record<string, { id: string; steps: Record<string, boolean> }>;
      };
      expect(Object.keys(state.demos)).toEqual(["costa-norte", "altos-del-valle"]);
      expect(state.demos["costa-norte"]?.id).toBe(tenantBySlug("costa-norte")?.params[0]);
      expect(state.demos["altos-del-valle"]?.steps).toEqual({ tenant: true, content: true });
      for (const secret of [OWNER, COSTA_OWNER, ALTOS_OWNER, "siteApiKey", "revalidateSecret"])
        expect(text).not.toContain(secret);
    });

    it("un estado viejo (solo SmartProp) se lee y se completa con las dos demos nuevas sin tocar SmartProp", async () => {
      await run();
      const full = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      const old = { ...full };
      delete old["demos"];
      writeFileSync(file, JSON.stringify(old));
      expect(loadStagingState(file, undefined)?.demos).toBeUndefined();
      // Base como si SmartProp ya estuviera completa y las nuevas no existieran.
      const smartpropId = (full["tenant"] as { id: string }).id;
      calls.length = 0;
      fakeDb.tenants.clear();
      fakeDb.tenants.set(smartpropId, {
        domain: STAGING_SITE_DOMAINS["demo-smartprop"],
        siteUrl: stagingSiteUrl("demo-smartprop"),
      });
      fakeDb.superadminInserted = 0;
      seedContent.mockClear();
      seedPublicContent.mockClear();
      const result = await run();
      expect(seedContent).not.toHaveBeenCalled();
      expect(seedPublicContent).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ tenant: "ya existia", contentSeeded: false });
      expect(result.demos.map((d) => [d.slug, d.tenant, d.contentSeeded])).toEqual([
        ["costa-norte", "creada", true],
        ["altos-del-valle", "creada", true],
      ]);
      const after = JSON.parse(readFileSync(file, "utf8")) as {
        tenant: { id: string };
        demos: Record<string, { id: string }>;
      };
      expect(after.tenant.id).toBe(smartpropId);
      expect(Object.keys(after.demos)).toEqual(["costa-norte", "altos-del-valle"]);
    });

    it("si una demo tiene publicaciones pero su paso de contenido no termino, se niega", async () => {
      await run();
      const state = JSON.parse(readFileSync(file, "utf8")) as {
        demos: Record<string, { id: string; steps: Record<string, boolean> }>;
      };
      const altos = state.demos["altos-del-valle"]!;
      delete altos.steps["content"];
      writeFileSync(file, JSON.stringify(state));
      fakeDb.listingsByTenant.set(altos.id, 4);
      fakeDb.superadminInserted = 0;
      seedPublicContent.mockClear();
      await expect(run()).rejects.toThrow(/Altos del Valle.*a medias|revisar/s);
      expect(seedPublicContent).not.toHaveBeenCalled();
    });

    it("si la siembra de una demo falla, SmartProp ya quedo hecha y la siguiente corrida retoma desde esa demo", async () => {
      seedPublicContent.mockRejectedValueOnce(new DemoError("fallo de Costa"));
      await expect(run()).rejects.toThrow(/fallo de Costa/);
      const partial = JSON.parse(readFileSync(file, "utf8")) as {
        steps: Record<string, boolean>;
        demos: Record<string, { steps: Record<string, boolean>; ownerTempPending?: boolean }>;
      };
      expect(partial.steps["content"]).toBe(true);
      expect(partial.demos["costa-norte"]?.steps).toEqual({ tenant: true });
      expect(partial.demos["costa-norte"]?.ownerTempPending).toBeUndefined();
      expect(partial.demos["altos-del-valle"]?.steps).toEqual({});
    });
  });

  describe("contrasena temporal por tenant", () => {
    const onDisk = () =>
      JSON.parse(readFileSync(file, "utf8")) as {
        ownerTempPending?: boolean;
        demos: Record<string, { ownerTempPending?: boolean; steps: Record<string, boolean> }>;
      };

    it("cada dueno recibe una temporal propia y vuelve a un hash aleatorio nuevo (dos escrituras por dueno)", async () => {
      await run();
      for (const email of [OWNER, COSTA_OWNER, ALTOS_OWNER]) {
        const writes = hashWrites(email) as string[];
        expect(writes).toHaveLength(2);
        expect(writes[0]).not.toBe(writes[1]);
      }
      const temporaries = [
        ...seedContent.mock.calls.map((c) => (c[0] as { password: string }).password),
        ...seedPublicContent.mock.calls.map((c) => (c[0] as { password: string }).password),
      ];
      expect(temporaries).toHaveLength(3);
      expect(new Set(temporaries).size).toBe(3);
      for (const temporary of temporaries) expect(JSON.stringify(calls)).not.toContain(temporary);
    });

    it("la bandera de cada tenant se guarda ANTES de poner su temporal y se baja al restablecer", async () => {
      const seen: { costa?: boolean | undefined; altos?: boolean | undefined } = {};
      fakeDb.onOwnerUpdate = (n) => {
        // 1-2: SmartProp (temporal y restablecer); 3: temporal de Costa; 5: temporal de Altos.
        if (n === 3) seen.costa = onDisk().demos["costa-norte"]?.ownerTempPending;
        if (n === 5) seen.altos = onDisk().demos["altos-del-valle"]?.ownerTempPending;
      };
      await run();
      expect(seen).toEqual({ costa: true, altos: true });
      const final = onDisk();
      expect(final.ownerTempPending).toBeUndefined();
      expect(final.demos["costa-norte"]?.ownerTempPending).toBeUndefined();
      expect(final.demos["altos-del-valle"]?.ownerTempPending).toBeUndefined();
    });

    it("si no se puede restablecer el hash de una demo, su bandera queda arriba y la proxima corrida la restablece primero", async () => {
      fakeDb.failOwnerUpdate = 4; // SmartProp usa 1-2; Costa: 3 (temporal) y 4 (restablecer, falla)
      await expect(run()).rejects.toThrow(/fallo simulado/);
      expect(onDisk().demos["costa-norte"]?.ownerTempPending).toBe(true);
      expect(onDisk().demos["costa-norte"]?.steps["content"]).toBeUndefined();
      expect(onDisk().ownerTempPending).toBeUndefined();

      calls.length = 0;
      fakeDb.failOwnerUpdate = 0;
      fakeDb.ownerUpdates = 0;
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 0;
      await run();
      const firstHashWrite = calls.findIndex((c) =>
        c.sql.includes(`UPDATE "User" SET "passwordHash"`),
      );
      const firstInsert = calls.findIndex((c) => c.sql.includes(`INSERT INTO "User"`));
      expect(calls[firstHashWrite]?.params[1]).toBe(COSTA_OWNER);
      expect(firstHashWrite).toBeLessThan(firstInsert);
      expect(onDisk().demos["costa-norte"]?.ownerTempPending).toBeUndefined();
      expect(onDisk().demos["costa-norte"]?.steps["content"]).toBe(true);
      expect(onDisk().demos["altos-del-valle"]?.steps["content"]).toBe(true);
    });

    it("si el proceso murio con la bandera de una demo arriba, solo restablece a ese dueno aunque el contenido ya estuviera", async () => {
      await run();
      const state = onDisk() as unknown as Record<string, unknown> & {
        demos: Record<string, Record<string, unknown>>;
      };
      state.demos["altos-del-valle"] = {
        ...state.demos["altos-del-valle"],
        ownerTempPending: true,
      };
      writeFileSync(file, JSON.stringify(state));
      calls.length = 0;
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 10;
      seedPublicContent.mockClear();
      await run();
      expect(hashWrites(ALTOS_OWNER)).toHaveLength(1);
      expect(hashWrites(COSTA_OWNER)).toHaveLength(0);
      expect(hashWrites(OWNER)).toHaveLength(0);
      expect(seedPublicContent).not.toHaveBeenCalled();
      expect(onDisk().demos["altos-del-valle"]?.ownerTempPending).toBeUndefined();
    });
  });

  it("D45: SmartProp se marca como bonificada con el motivo fijo, solo si no tiene marca, con el rol del superadmin", async () => {
    await run();
    const mark = calls.find((c) => c.sql.includes(`"complimentaryReason"`));
    expect(mark).toBeDefined();
    expect(mark?.params[1]).toBe("Demo de SmartBusiness");
    // Idempotente y sin pisar una marca puesta a mano desde el backoffice.
    expect(mark?.sql).toMatch(/"complimentaryReason" IS NULL/);
    // Solo toca al tenant de staging (y solo si es `demo-smartprop`), y el rol del superadmin esta fijado antes (trigger tenant_protect_columns).
    expect(mark?.params).toEqual([expect.any(String), "Demo de SmartBusiness", "demo-smartprop"]);
    expect(mark?.sql).toMatch(/"slug" = \$3/);
    const index = calls.indexOf(mark!);
    expect(
      calls.slice(0, index).some((c) => c.sql.includes("app.role") && c.sql.includes("superadmin")),
    ).toBe(true);
    expect(calls.filter((c) => c.sql.includes(`"complimentaryReason"`))).toHaveLength(1);
  });

  it("el dueno y el agente de SmartProp nacen con un hash aleatorio y el dueno usa la direccion real", async () => {
    await run();
    const users = calls
      .filter((c) => c.sql.includes(`INSERT INTO "User"`) && !c.sql.includes("'superadmin'"))
      .slice(0, 2);
    expect(users.map((c) => c.params[1])).toEqual(["owner", "agent"]);
    expect(users[0]?.params[2]).toBe(OWNER);
    expect(users[1]?.params[2]).toBe("agente@demo-smartprop.example.com");
    const hashes = users.map((c) => c.params[4] as string);
    expect(hashes.every((h) => h.startsWith("$2"))).toBe(true);
    expect(new Set(hashes).size).toBe(2);
  });

  it("la contrasena temporal del dueno se descarta al terminar", async () => {
    await run();
    const writes = hashWrites() as string[];
    expect(writes).toHaveLength(2);
    expect(writes[0]).not.toBe(writes[1]);
    const temporary = (seedContent.mock.calls[0]?.[0] as { password: string }).password;
    expect(temporary.length).toBeGreaterThanOrEqual(32);
    expect(JSON.stringify(calls)).not.toContain(temporary);
  });

  it("si la siembra por la API falla, igual se descarta la contrasena temporal y no se marca el contenido", async () => {
    seedContent.mockRejectedValue(new DemoError("fallo de prueba"));
    await expect(run()).rejects.toThrow(/fallo de prueba/);
    expect(hashWrites()).toHaveLength(2);
    expect(JSON.parse(readFileSync(file, "utf8")).steps.content).toBeUndefined();
  });

  it("es idempotente: con el contenido ya sembrado no vuelve a tocar la API ni la contrasena", async () => {
    await run();
    calls.length = 0;
    seedContent.mockClear();
    fakeDb.superadminInserted = 0;
    fakeDb.listings = 10;
    const again = await run();
    expect(again).toMatchObject({ superadmin: "ya existia", contentSeeded: false });
    expect(seedContent).not.toHaveBeenCalled();
    expect(hashWrites()).toHaveLength(0);
  });

  it("si el superadmin ya existe y no hay estado local, se niega y no deja un estado falso", async () => {
    fakeDb.superadminInserted = 0;
    await expect(run()).rejects.toThrow(/TOTP/);
    expect(existsSync(file)).toBe(false);
  });

  it("no repite publicaciones si hay a medias", async () => {
    await run();
    const state = JSON.parse(readFileSync(file, "utf8")) as { steps: Record<string, boolean> };
    delete state.steps["content"];
    (await import("node:fs")).writeFileSync(file, JSON.stringify(state));
    fakeDb.listings = 3;
    await expect(run()).rejects.toThrow(/a medias|revisar/);
  });

  describe("destino: se niega si la base conectada no es la del marcador", () => {
    it.each([
      ["otra base", { user: "migrator", database: "produccion", hasTenant: true }],
      ["otro rol", { user: "app", database: "railway", hasTenant: true }],
      ["sin el esquema de SmartProp", { user: "migrator", database: "railway", hasTenant: false }],
    ])("%s", async (_name, identity) => {
      fakeDb.identity = identity;
      await expect(run()).rejects.toThrow(/marcador/);
      const writes = calls.filter((c) => /^\s*(INSERT|UPDATE|DELETE)/i.test(c.sql));
      expect(writes).toHaveLength(0);
      expect(seedContent).not.toHaveBeenCalled();
      expect(existsSync(file)).toBe(false);
    });
  });

  describe("staging.json no guarda las claves del sitio", () => {
    it("el estado nuevo no trae siteApiKey ni revalidateSecret, pero la base si las recibe cifradas", async () => {
      await run();
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/siteApiKey|revalidateSecret/);
      expect(Object.keys((JSON.parse(text) as { tenant: object }).tenant)).toEqual(["id"]);
      const tenant = calls.find((c) => c.sql.includes(`INSERT INTO "Tenant"`));
      expect(String(tenant?.params[6])).toMatch(/^v1\./);
      expect(String(tenant?.params[7])).toMatch(/^v1\./);
    });

    it("un estado viejo con las claves se limpia al leerlo y al volver a guardarlo", async () => {
      await run();
      const state = JSON.parse(readFileSync(file, "utf8")) as { tenant: Record<string, string> };
      state.tenant["siteApiKey"] = "clave-vieja-del-sitio";
      state.tenant["revalidateSecret"] = "secreto-viejo-de-revalidacion";
      writeFileSync(file, JSON.stringify(state));
      expect(JSON.stringify(loadStagingState(file, undefined))).not.toContain("viejo");
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 10;
      await run();
      const text = readFileSync(file, "utf8");
      expect(text).not.toContain("clave-vieja-del-sitio");
      expect(text).not.toContain("secreto-viejo-de-revalidacion");
    });
  });

  describe("contrasena temporal del dueno", () => {
    const stateOnDisk = () =>
      JSON.parse(readFileSync(file, "utf8")) as {
        ownerTempPending?: boolean;
        steps: Record<string, boolean>;
      };

    it("la bandera de pendiente se guarda ANTES de poner la contrasena temporal y se baja al restablecer", async () => {
      const seen: (boolean | undefined)[] = [];
      fakeDb.onOwnerUpdate = () => seen.push(stateOnDisk().ownerTempPending);
      await run();
      // 1.a escritura: la temporal (la bandera ya esta en el disco); 2.a: el hash aleatorio final.
      expect(seen[0]).toBe(true);
      expect(stateOnDisk().ownerTempPending).toBeUndefined();
      expect(stateOnDisk().steps.content).toBe(true);
    });

    it("si no se puede restablecer el hash, la bandera queda arriba y la proxima corrida lo restablece primero", async () => {
      fakeDb.failOwnerUpdate = 2; // falla el restablecimiento del `finally` (la 2.a escritura)
      await expect(run()).rejects.toThrow(/fallo simulado/);
      expect(stateOnDisk().ownerTempPending).toBe(true);
      expect(stateOnDisk().steps.content).toBeUndefined();

      calls.length = 0;
      fakeDb.failOwnerUpdate = 0;
      fakeDb.ownerUpdates = 0;
      fakeDb.superadminInserted = 0;
      await run();
      const firstHashWrite = calls.findIndex((c) =>
        c.sql.includes(`UPDATE "User" SET "passwordHash"`),
      );
      const firstInsert = calls.findIndex((c) => c.sql.includes(`INSERT INTO "User"`));
      expect(firstHashWrite).toBeGreaterThan(-1);
      expect(firstHashWrite).toBeLessThan(firstInsert);
      expect(stateOnDisk().ownerTempPending).toBeUndefined();
      expect(stateOnDisk().steps.content).toBe(true);
    });

    it("si el proceso murio con la bandera arriba, restablece el hash aunque el contenido ya estuviera sembrado", async () => {
      await run();
      const state = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      writeFileSync(file, JSON.stringify({ ...state, ownerTempPending: true }));
      calls.length = 0;
      fakeDb.superadminInserted = 0;
      fakeDb.listings = 10;
      seedContent.mockClear();
      await run();
      const writes = hashWrites() as string[];
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatch(/^\$2/);
      expect(seedContent).not.toHaveBeenCalled();
      expect(stateOnDisk().ownerTempPending).toBeUndefined();
    });
  });

  it("la bonificacion de la configuracion usa SET LOCAL dentro de una transaccion (no un set_config de sesion)", async () => {
    await run();
    const sqls = calls.map((c) => c.sql.trim());
    const begin = sqls.indexOf("BEGIN");
    const setLocal = sqls.indexOf("SET LOCAL app.role = 'superadmin'");
    const charge = sqls.findIndex((sql) => sql.includes(`INSERT INTO "Charge"`));
    const commit = sqls.indexOf("COMMIT");
    expect(begin).toBeGreaterThan(-1);
    expect(setLocal).toBeGreaterThan(begin);
    expect(charge).toBeGreaterThan(setLocal);
    expect(commit).toBeGreaterThan(charge);
    expect(sqls.some((sql) => sql.includes("set_config"))).toBe(false);
  });
});

describe("estado cifrado con DEMO_STATE_KEY", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "staging-state-"));
    file = join(dir, "staging.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("con clave, el TOTP no queda en claro y se lee de vuelta", () => {
    const state = newStagingState();
    saveStagingState(state, file, STATE_KEY);
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(state.superadmin.totpSecret);
    expect(text).not.toContain(state.tenant.id);
    expect(JSON.parse(text)).toMatchObject({ target: "staging", encrypted: expect.any(String) });
    expect(loadStagingState(file, STATE_KEY)).toEqual(state);
    const now = Date.UTC(2026, 10, 24, 12, 0, 0);
    expect(stagingTotpCode(file, now, STATE_KEY)).toBe(totp(state.superadmin.totpSecret, now));
    expect(stagingTotpSetup(file, STATE_KEY).secret).toBe(state.superadmin.totpSecret);
  });

  it("sin clave o con otra clave se niega con un mensaje fijo, sin mostrar nada", () => {
    const state = newStagingState();
    saveStagingState(state, file, STATE_KEY);
    expect(() => loadStagingState(file, undefined)).toThrow(/DEMO_STATE_KEY/);
    const other = Buffer.alloc(32, 1).toString("base64");
    let message = "";
    try {
      loadStagingState(file, other);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/descifrar/);
    expect(message).not.toContain(state.superadmin.totpSecret);
  });

  it("un archivo en claro (de antes) se lee con clave y se vuelve a cifrar al guardar", () => {
    const state = newStagingState();
    saveStagingState(state, file, undefined);
    expect(readFileSync(file, "utf8")).toContain(state.superadmin.totpSecret);
    const loaded = loadStagingState(file, STATE_KEY);
    expect(loaded).toEqual(state);
    saveStagingState(loaded!, file, STATE_KEY);
    expect(readFileSync(file, "utf8")).not.toContain(state.superadmin.totpSecret);
  });

  it("sin DEMO_STATE_KEY la demo sigue igual (en claro) y una clave mal formada se rechaza por nombre", () => {
    expect(stagingStateKey({})).toBeUndefined();
    expect(stagingStateKey({ DEMO_STATE_KEY: STATE_KEY })).toBe(STATE_KEY);
    expect(() => stagingStateKey({ DEMO_STATE_KEY: "corta" })).toThrow(/DEMO_STATE_KEY/);
  });

  it("el estado se guarda con la clave del entorno cuando no se pasa una", () => {
    process.env["DEMO_STATE_KEY"] = STATE_KEY;
    const state = newStagingState();
    saveStagingState(state, file);
    expect(readFileSync(file, "utf8")).not.toContain(state.superadmin.totpSecret);
    expect(loadStagingState(file)).toEqual(state);
  });

  it("un archivo danado o de otro destino se rechaza", () => {
    writeFileSync(file, "{no es json");
    expect(() => loadStagingState(file, undefined)).toThrow(/danado/);
    writeFileSync(file, JSON.stringify({ target: "demo" }));
    expect(() => loadStagingState(file, undefined)).toThrow(/no es de staging/);
  });
});

describe("setSuperadminPassword: la elige la persona, solo viaja su hash", () => {
  const config = {
    databaseUrl: baseEnv.STAGING_DATABASE_URL,
    superadminEmail: SUPERADMIN,
    marker: { projectId: STAGING_RAILWAY_PROJECT_ID, database: "railway" },
    rateLimitSalt: SALT,
  };
  const sqlOf = () => calls.map((c) => c.sql.trim());
  beforeEach(() => {
    calls.length = 0;
  });

  it("guarda un hash bcrypt (nunca el texto) para el superadmin de esa direccion", async () => {
    const password = "una-clave-larga-123";
    expect((await setSuperadminPassword(config, password)).updated).toBe(true);
    const update = calls.find((c) => c.sql.includes(`UPDATE "User"`));
    expect(update?.sql).toContain(`"role" = 'superadmin'`);
    expect(update?.params[0]).toBe(SUPERADMIN);
    const hash = update?.params[1] as string;
    expect(hash).not.toContain(password);
    expect(await (await import("bcryptjs")).default.compare(password, hash)).toBe(true);
    expect(hash.startsWith("$2")).toBe(true);
    expect(hash.split("$")[2]).toBe("12");
  });

  it("en una sola transaccion: cambia el hash, cierra todas las sesiones y reinicia los contadores", async () => {
    const result = await setSuperadminPassword(config, "una-clave-larga-123");
    expect(result).toEqual({ updated: true, sessionsRevoked: 3, countersReset: true });
    const sqls = sqlOf();
    const order = [
      sqls.indexOf("BEGIN"),
      sqls.findIndex((q) => q.startsWith(`UPDATE "User"`)),
      sqls.findIndex((q) => q.startsWith(`UPDATE "RefreshToken"`)),
      sqls.findIndex((q) => q.startsWith(`DELETE FROM "LoginRateLimit"`)),
      sqls.indexOf("COMMIT"),
    ];
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(sqls).not.toContain("ROLLBACK");

    const refresh = calls.find((c) => c.sql.includes(`UPDATE "RefreshToken"`));
    expect(refresh?.sql).toContain(`"revokedAt" IS NULL`);
    expect(refresh?.sql).toContain(`"revokedAt" = now()`);
    expect(refresh?.params).toEqual(["sa-id"]);

    const del = calls.find((c) => c.sql.includes(`DELETE FROM "LoginRateLimit"`));
    const keys = del?.params[0] as string[];
    expect(keys).toEqual(superadminCounterKeys(SALT, "sa-id", SUPERADMIN));
    expect(new Set(keys).size).toBe(4);
    // Solo viajan hashes: ni el email ni el id aparecen en la consulta.
    expect(JSON.stringify(del)).not.toContain(SUPERADMIN);
    expect(JSON.stringify(del)).not.toContain("sa-id");
  });

  it("deja AuditLog dentro de la transaccion, sin datos personales ni la contrasena", async () => {
    const password = "una-clave-larga-123";
    await setSuperadminPassword(config, password);
    const index = calls.findIndex((c) => c.sql.includes(`INSERT INTO "AuditLog"`));
    expect(index).toBeGreaterThan(-1);
    const audit = calls[index];
    expect(audit?.params[0]).toBe("sa-id");
    expect(audit?.params[1]).toBe(SUPERADMIN_PASSWORD_SET_ACTION);
    expect(JSON.parse(audit?.params[2] as string)).toEqual({
      via: "staging-cli",
      sessionsRevoked: 3,
      countersReset: true,
    });
    const serialized = JSON.stringify(audit);
    expect(serialized).not.toContain(SUPERADMIN);
    expect(serialized).not.toContain(password);
    const hash = calls.find((c) => c.sql.includes(`UPDATE "User"`))?.params[1] as string;
    expect(serialized).not.toContain(hash);
    const commit = calls.findIndex((c) => c.sql.trim() === "COMMIT");
    expect(index).toBeLessThan(commit);
  });

  it("sin la sal no puede reiniciar contadores: igual cambia el hash y cierra sesiones, y lo informa", async () => {
    const { rateLimitSalt: _salt, ...withoutSalt } = config;
    const result = await setSuperadminPassword(withoutSalt, "una-clave-larga-123");
    expect(result).toEqual({ updated: true, sessionsRevoked: 3, countersReset: false });
    expect(calls.some((c) => c.sql.includes("LoginRateLimit"))).toBe(false);
    expect(sqlOf()).toContain("COMMIT");
  });

  it("si no hay superadmin con esa direccion, deshace todo y no toca sesiones", async () => {
    fakeDb.superadminRows = 0;
    const result = await setSuperadminPassword(config, "una-clave-larga-123");
    expect(result).toEqual({ updated: false, sessionsRevoked: 0, countersReset: false });
    expect(sqlOf()).toContain("ROLLBACK");
    expect(sqlOf()).not.toContain("COMMIT");
    expect(calls.some((c) => c.sql.includes(`UPDATE "RefreshToken"`))).toBe(false);
  });

  it("si falla la revocacion de sesiones, el hash nuevo no queda guardado (ROLLBACK)", async () => {
    fakeDb.failRefreshUpdate = true;
    await expect(setSuperadminPassword(config, "una-clave-larga-123")).rejects.toThrow(
      /fallo simulado/,
    );
    expect(sqlOf()).toContain("ROLLBACK");
    expect(sqlOf()).not.toContain("COMMIT");
  });

  it("se niega ANTES de escribir si la base no es la del marcador", async () => {
    fakeDb.identity = { user: "migrator", database: "produccion", hasTenant: true };
    await expect(setSuperadminPassword(config, "una-clave-larga-123")).rejects.toThrow(/marcador/);
    expect(sqlOf()).not.toContain("BEGIN");
    expect(calls.some((c) => /UPDATE|DELETE/.test(c.sql))).toBe(false);
  });

  it("rechaza lo que la API rechazaria, sin tocar la base", async () => {
    await expect(setSuperadminPassword(config, "corta")).rejects.toThrow(/al menos/);
    await expect(setSuperadminPassword(config, "ñ".repeat(40))).rejects.toThrow(/72 bytes/);
    expect(calls).toHaveLength(0);
  });
});

describe("contadores del superadmin: espejo de la API", () => {
  const api = (path: string): string =>
    readFileSync(new URL(`../../../apps/api/src/${path}`, import.meta.url), "utf8");

  it("los scopes son los mismos que usa la API", () => {
    const config = api("modules/auth/auth.config.ts");
    for (const [name, scope] of Object.entries(RATE_LIMIT_SCOPES)) {
      expect(config).toContain(`${name}: "${scope}"`);
    }
  });

  it("el HMAC y la normalizacion del email son los de la API", () => {
    const limiter = api("shared/ratelimit/rate-limiter.ts");
    expect(limiter).toContain(
      'createHmac("sha256", salt).update(`${scope}\\u0000${value}`).digest("hex")',
    );
    expect(limiter).toContain('email.trim().normalize("NFKC").toLowerCase()');
    // Mismo resultado que la formula de la API calculada a mano.
    expect(hashRateLimitKey("sal", "auth:2fa:lock", "u1")).toBe(
      createHmac("sha256", "sal").update("auth:2fa:lock\u0000u1").digest("hex"),
    );
    expect(normalizeEmailKey("  Hola@Example.ORG ")).toBe("hola@example.org");
  });

  it("la API reinicia esos contadores asi: limiter.reset(scope, id) tras un 2FA correcto, y el email normalizado", () => {
    const service = api("modules/auth/auth.service.ts");
    expect(service).toContain("limiter.reset(SCOPES.twoFactorFailures, user.id)");
    expect(service).toContain("limiter.reset(SCOPES.twoFactorUser, userId)");
    expect(service).toContain(
      "limiter.reset(SCOPES.loginEmail, normalizeEmailKey(user.emailNorm))",
    );
    expect(service).toContain("hashRateLimitKey(deps.rateLimitSalt, SCOPES.twoFactorLock, userId)");
  });

  it("revocar sesiones es poner revokedAt a todos los refresh tokens vigentes del usuario", () => {
    const repo = api("modules/auth/session.repository.ts");
    expect(repo).toMatch(
      /revokeAllSessions[\s\S]*?\{ revokedAt: now \},[\s\S]*?\{ \.\.\.ownerWhere\(principal\), revokedAt: null \}/,
    );
  });
});

describe("stagingStatus: solo conteos", () => {
  const target = {
    databaseUrl: baseEnv.STAGING_DATABASE_URL,
    marker: { projectId: STAGING_RAILWAY_PROJECT_ID, database: "railway" },
  };
  beforeEach(() => {
    calls.length = 0;
  });

  it("no consulta ni imprime slugs, emails ni nombres: solo cuentas agregadas", async () => {
    const lines = await stagingStatus(target);
    const sql = calls.map((c) => c.sql).join("\n");
    expect(sql).not.toMatch(/"slug"|"email"|"emailNorm"|"name"|"legalName"|"domain"/);
    expect(sql).not.toMatch(/SELECT\s+t\./);
    expect(sql).toContain("GROUP BY");
    expect(lines.some((l) => l.startsWith("usuarios x: 1 (1 activos)"))).toBe(true);
    expect(lines.join("\n")).toContain("publicaciones: 10 (10 publicadas), consultas: 5");
    expect(lines.join("\n")).not.toContain("example");
    // Solo lectura.
    expect(calls.some((c) => /^\s*(INSERT|UPDATE|DELETE)/i.test(c.sql))).toBe(false);
  });

  it("se niega si la base no es la del marcador", async () => {
    fakeDb.identity = { user: "app", database: "railway", hasTenant: true };
    await expect(stagingStatus(target)).rejects.toThrow(/marcador/);
    expect(calls).toHaveLength(1);
  });
});
