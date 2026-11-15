import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const API_ROOT = fileURLToPath(new URL("../../../apps/api/", import.meta.url));
const FAKES_ROOT = fileURLToPath(new URL("../../../infra/fakes/", import.meta.url));
const EXTENSIONS_SQL = fileURLToPath(
  new URL("../../../infra/postgres/init/01-extensions.sql", import.meta.url),
);

export const API_AES_GCM = new URL(
  "../../../apps/api/src/shared/crypto/aes-gcm.ts",
  import.meta.url,
).href;

/**
 * Tablas y cambios que escribe M9-02 (migracion 028+) y que el script espera. Hasta que esa migracion exista en
 * `main`, la prueba los crea con el MISMO DDL que se pide en el informe ("pedidos de contrato"). Cuando M9-02
 * entre, `IF NOT EXISTS` los deja como estan y la prueba verifica el esquema real.
 */
const PENDING_M9_SCHEMA = `
  CREATE TABLE IF NOT EXISTS "OnboardingRun" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL UNIQUE REFERENCES "Tenant" ("id"),
    "steps" jsonb NOT NULL,
    "runs" integer NOT NULL DEFAULT 1 CHECK ("runs" >= 1),
    "startedAt" timestamptz NOT NULL DEFAULT now(),
    "finishedAt" timestamptz,
    "updatedAt" timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS "Deployment" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "tenantId" uuid NOT NULL REFERENCES "Tenant" ("id"),
    "version" text NOT NULL CHECK ("version" ~ '^[0-9a-f]{7,40}$'),
    "wave" integer NOT NULL CHECK ("wave" IN (0, 1)),
    "status" text NOT NULL,
    "startedAt" timestamptz NOT NULL DEFAULT now(),
    "finishedAt" timestamptz,
    "smoke" jsonb,
    "rolledBackTo" text,
    UNIQUE ("tenantId", "version")
  );
  -- El dueño se invita con rol 'owner' (la CHECK actual solo admite admin y agent).
  ALTER TABLE "Invitation" DROP CONSTRAINT IF EXISTS "Invitation_role_check";
  ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_role_check" CHECK ("role" IN ('owner', 'admin', 'agent'));
`;

function uriFor(base: string, user: string, password: string): string {
  const url = new URL(base);
  url.username = user;
  url.password = password;
  return url.toString();
}

function run(command: string[], cwd: string, env: Record<string, string>): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", ...command], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else
        reject(new Error(`${command.join(" ")} termino con ${String(code)}:\n${out.slice(-1500)}`));
    });
  });
}

export interface TestDatabase {
  superuserUri: string;
  migratorUri: string;
  appUri: string;
  /** Cliente del rol `migrator` (para sembrar y verificar). El que llama lo cierra. */
  migrator(): Promise<pg.Client>;
  superuser(): Promise<pg.Client>;
  stop(): Promise<void>;
}

/** Postgres 16 real + roles + migraciones de la API + `db:ensure-partitions` (lo mismo que `pnpm db:deploy`) + el esquema M9 pendiente. */
export async function startDatabase(): Promise<TestDatabase> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer("postgres:16")
    .withDatabase("smartprop_test")
    .withUsername("smartprop")
    .withPassword("test-only-password")
    .withTmpFs({ "/var/lib/postgresql/data": "rw" })
    .withCommand(["postgres", "-c", "fsync=off", "-c", "synchronous_commit=off"])
    .withCopyFilesToContainer([
      { source: EXTENSIONS_SQL, target: "/docker-entrypoint-initdb.d/01-extensions.sql" },
    ])
    .withStartupTimeout(180_000)
    .start();
  const superuserUri = container.getConnectionUri();
  const passwords = {
    migrator: randomBytes(18).toString("hex"),
    app: randomBytes(18).toString("hex"),
    readonly: randomBytes(18).toString("hex"),
  };
  const migratorUri = uriFor(superuserUri, "migrator", passwords.migrator);
  const appUri = uriFor(superuserUri, "app", passwords.app);
  const db: TestDatabase = {
    superuserUri,
    migratorUri,
    appUri,
    async migrator() {
      const client = new pg.Client({ connectionString: migratorUri });
      await client.connect();
      return client;
    },
    async superuser() {
      const client = new pg.Client({ connectionString: superuserUri });
      await client.connect();
      return client;
    },
    async stop() {
      await container.stop({ remove: true, timeout: 10 }).catch(() => undefined);
    },
  };
  try {
    await run(["src/db/bootstrap.ts"], API_ROOT, {
      BOOTSTRAP_DATABASE_URL: superuserUri,
      MIGRATOR_DB_PASSWORD: passwords.migrator,
      APP_DB_PASSWORD: passwords.app,
      READONLY_DB_PASSWORD: passwords.readonly,
    });
    // `pnpm db:deploy` = migrar + asegurar las particiones, ambos con el rol de migraciones.
    await run(["src/db/migrate.ts", "up"], API_ROOT, { MIGRATOR_DATABASE_URL: migratorUri });
    await run(["src/db/ensure-partitions.ts"], API_ROOT, { MIGRATOR_DATABASE_URL: migratorUri });
    const client = await db.migrator();
    try {
      await client.query(PENDING_M9_SCHEMA);
    } finally {
      await client.end();
    }
  } catch (error) {
    await db.stop();
    throw error;
  }
  return db;
}

export interface FakesServer {
  origin: string;
  inspect<T = unknown>(path: string): Promise<T>;
  control(method: "POST" | "DELETE", path: string, body?: unknown): Promise<void>;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Servidor de fakes de `infra/fakes` (el del Compose de pruebas) en un puerto libre. */
export async function startFakes(): Promise<FakesServer> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: FAKES_ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: "ignore",
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const stop = async (): Promise<void> => {
    if (exited) return;
    child.kill();
    for (let i = 0; i < 50 && !exited; i += 1) await delay(100);
  };
  for (let attempt = 0; ; attempt += 1) {
    if (exited || attempt > 150) {
      await stop();
      throw new Error("el servidor de fakes no arranco");
    }
    try {
      if ((await fetch(`${origin}/health`)).ok) break;
    } catch {
      // todavia no escucha
    }
    await delay(100);
  }
  return {
    origin,
    async inspect<T>(path: string) {
      return (await (await fetch(`${origin}${path}`)).json()) as T;
    },
    async control(method, path, body) {
      await fetch(`${origin}${path}`, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    },
    stop,
  };
}

export { REPO };
