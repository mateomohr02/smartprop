import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoError } from "./config.js";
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
      if (sql.includes(`INSERT INTO "User"`) && sql.includes("'superadmin'")) {
        return { rows: [{ id: "x" }], rowCount: fakeDb.superadminInserted };
      }
      if (sql.includes(`SELECT count(*) AS n FROM "Listing"`)) {
        return { rows: [{ n: String(fakeDb.listings) }], rowCount: 1 };
      }
      if (sql.includes("count(*) AS n")) return { rows: [{ n: "1" }], rowCount: 1 };
      if (sql.includes(`FROM "Plan"`)) {
        return { rows: [{ id: "plan-id", priceAmount: 222_200 }], rowCount: 1 };
      }
      if (sql.includes(`UPDATE "User"`)) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }
  }
  return { default: { Client } };
});

const seedContent = vi.fn();
vi.mock("./seed-api.js", () => ({
  seedSmartpropContent: (...args: unknown[]) => seedContent(...args) as Promise<string[]>,
  seedSmartpropLeads: vi.fn(async () => 5),
}));

const {
  resolveStagingConfig,
  seedStaging,
  setSuperadminPassword,
  stagingTotpCode,
  stagingTotpSetup,
  newStagingState,
} = await import("./staging.js");
const { saveStagingState, STAGING_API_ORIGIN, STAGING_SITE_DOMAIN } = await import("./staging.js");

const SUPERADMIN = "superadmin-real@example.org";
const OWNER = "owner-real@example.org";
const KEY = Buffer.alloc(32, 7).toString("base64");
const baseEnv = {
  DEMO_TARGET: "staging",
  STAGING_DATABASE_URL: "postgresql://migrator:clave-secreta@proxy.example:1234/railway",
  DATA_ENCRYPTION_KEY: KEY,
  DEMO_SUPERADMIN_EMAIL: SUPERADMIN,
  DEMO_SMARTPROP_OWNER_EMAIL: OWNER,
  CLOUDINARY_CLOUD_NAME: "nube",
  CLOUDINARY_API_KEY: "clave",
  CLOUDINARY_API_SECRET: "secreto-cloudinary",
};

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
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = () => seedStaging(resolveStagingConfig(baseEnv), { stateFile: file });
  const hashWrites = () =>
    calls.filter((c) => c.sql.includes(`UPDATE "User" SET "passwordHash"`)).map((c) => c.params[2]);

  it("crea todo y deja el estado sin direcciones ni contrasenas", async () => {
    const result = await run();
    expect(result).toMatchObject({ superadmin: "creado", contentSeeded: true });
    const text = readFileSync(file, "utf8");
    for (const secret of [SUPERADMIN, OWNER, "clave-secreta", "secreto-cloudinary", KEY]) {
      expect(text).not.toContain(secret);
    }
    expect(JSON.parse(text)).toMatchObject({ target: "staging", steps: { content: true } });
  });

  it("la suscripcion no lleva id de Mercado Pago y el sitio es classic en el dominio de demo", async () => {
    await run();
    const sub = calls.find((c) => c.sql.includes(`INSERT INTO "Subscription"`));
    expect(sub?.params[5]).toBeNull();
    expect(JSON.stringify(sub?.params)).not.toContain("mpdemo");
    const tenant = calls.find((c) => c.sql.includes(`INSERT INTO "Tenant"`));
    expect(tenant?.params).toContain(STAGING_SITE_DOMAIN);
    expect(tenant?.params).toContain(`https://${STAGING_SITE_DOMAIN}`);
    const site = calls.find((c) => c.sql.includes(`INSERT INTO "TenantSite" `));
    expect((JSON.parse(site?.params[1] as string) as { template: string }).template).toBe(
      "classic",
    );
    const waive = calls.find((c) => c.sql.includes(`INSERT INTO "Charge"`));
    expect(waive).toBeDefined();
  });

  it("el dueno y el agente nacen con un hash aleatorio y el dueno usa la direccion real", async () => {
    await run();
    const users = calls.filter(
      (c) => c.sql.includes(`INSERT INTO "User"`) && !c.sql.includes("'superadmin'"),
    );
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
});

describe("setSuperadminPassword: la elige la persona, solo viaja su hash", () => {
  const config = { databaseUrl: baseEnv.STAGING_DATABASE_URL, superadminEmail: SUPERADMIN };
  beforeEach(() => {
    calls.length = 0;
  });

  it("guarda un hash bcrypt (nunca el texto) para el superadmin de esa direccion", async () => {
    const password = "una-clave-larga-123";
    expect(await setSuperadminPassword(config, password)).toBe(true);
    const update = calls.find((c) => c.sql.includes(`UPDATE "User"`));
    expect(update?.sql).toContain(`"role" = 'superadmin'`);
    expect(update?.params[0]).toBe(SUPERADMIN);
    const hash = update?.params[1] as string;
    expect(hash).not.toContain(password);
    expect(await (await import("bcryptjs")).default.compare(password, hash)).toBe(true);
    expect(hash.startsWith("$2")).toBe(true);
    expect(hash.split("$")[2]).toBe("12");
  });

  it("rechaza lo que la API rechazaria, sin tocar la base", async () => {
    await expect(setSuperadminPassword(config, "corta")).rejects.toThrow(/al menos/);
    await expect(setSuperadminPassword(config, "ñ".repeat(40))).rejects.toThrow(/72 bytes/);
    expect(calls).toHaveLength(0);
  });
});
