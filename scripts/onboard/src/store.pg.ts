import { createHash, randomBytes } from "node:crypto";
import {
  OnboardingStepsSchema,
  initialOnboardingSteps,
  type OnboardingSteps,
  type TenantSite,
} from "@smartprop/shared";
import pg from "pg";
import { StepError } from "./errors.js";
import type {
  InviteOwnerInput,
  NewTenantInput,
  OnboardingStore,
  RunRow,
  TenantRow,
} from "./store.js";

/**
 * Implementacion Postgres. Conecta con el rol de migraciones (BYPASSRLS, dueño de las tablas): no es la
 * conexion de la API y no pasa por el guard del ORM, asi que TODAS las consultas llevan `tenantId` a mano.
 * Los cambios de `Tenant` fijan `app.role = 'superadmin'` en la transaccion (el trigger
 * `tenant_protect_columns` solo deja tocar claves, dominio, estado y tanda a ese contexto).
 *
 * Tablas que escribe M9-02 y que este store espera (ver el informe de la tarea, "pedidos de contrato"):
 *   "OnboardingRun" ("id" uuid PK, "tenantId" uuid UNIQUE, "steps" jsonb, "runs" int, "startedAt", "finishedAt", "updatedAt")
 *   "Deployment" (ver `release.pg.ts`).
 */

interface TenantDbRow {
  id: string;
  slug: string;
  status: string;
  timezone: string;
  domain: string | null;
  wave: string | number | null;
  vercelProjectId: string | null;
  revalidateSecretEnc: string | null;
  siteApiKeyEnc: string | null;
}

const TENANT_COLUMNS = `"id", "slug", "status", "timezone", "domain", "wave", "vercelProjectId", "revalidateSecretEnc", "siteApiKeyEnc"`;

function toTenant(row: TenantDbRow): TenantRow {
  const wave = row.wave === null ? 1 : Number(row.wave);
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    timezone: row.timezone,
    domain: row.domain,
    wave: Number.isInteger(wave) ? wave : 1,
    vercelProjectId: row.vercelProjectId,
    revalidateSecretEnc: row.revalidateSecretEnc,
    siteApiKeyEnc: row.siteApiKeyEnc,
  };
}

export class PgOnboardingStore implements OnboardingStore {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
  }

  private async tx<T>(
    work: (client: pg.PoolClient) => Promise<T>,
    asSuperadmin = false,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (asSuperadmin) await client.query(`SELECT set_config('app.role', 'superadmin', true)`);
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async withRunLock<T>(
    slug: string,
    work: () => Promise<T>,
  ): Promise<{ locked: false } | { locked: true; value: T }> {
    // Candado de sesion en una conexion dedicada: si el proceso muere, Postgres lo libera solo.
    const client = await this.pool.connect();
    try {
      const got = await client.query<{ ok: boolean }>(
        `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok`,
        [`onboard:${slug}`],
      );
      if (!got.rows[0]?.ok) return { locked: false };
      try {
        return { locked: true, value: await work() };
      } finally {
        await client.query(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [
          `onboard:${slug}`,
        ]);
      }
    } finally {
      client.release();
    }
  }

  async findTenant(slug: string): Promise<TenantRow | null> {
    const res = await this.pool.query<TenantDbRow>(
      `SELECT ${TENANT_COLUMNS} FROM "Tenant" WHERE "slug" = $1`,
      [slug],
    );
    return res.rows[0] ? toTenant(res.rows[0]) : null;
  }

  async ensureTenant(input: NewTenantInput): Promise<{ tenant: TenantRow; created: boolean }> {
    return this.tx(async (client) => {
      // Primero se busca: las CHECK de la tabla se evaluan ANTES de resolver el conflicto, y un tenant
      // existente se reanuda sin volver a pasar zona horaria ni dominio.
      const found = await client.query<TenantDbRow>(
        `SELECT ${TENANT_COLUMNS} FROM "Tenant" WHERE "slug" = $1`,
        [input.slug],
      );
      if (found.rows[0]) return { tenant: toTenant(found.rows[0]), created: false };
      // Corre bajo el candado de la corrida: nadie mas crea este slug. El ON CONFLICT cubre una carrera con el backoffice.
      await client.query(
        `INSERT INTO "Tenant" ("slug", "timezone", "domain", "wave", "status")
         VALUES ($1, $2, $3, $4, 'provisioning') ON CONFLICT ("slug") DO NOTHING`,
        [input.slug, input.timezone, input.domain, String(input.wave)],
      );
      const res = await client.query<TenantDbRow>(
        `SELECT ${TENANT_COLUMNS} FROM "Tenant" WHERE "slug" = $1`,
        [input.slug],
      );
      return { tenant: toTenant(res.rows[0]!), created: true };
    });
  }

  private toRun(row: { id: string; tenantId: string; steps: unknown; runs: number }): RunRow {
    return {
      id: row.id,
      tenantId: row.tenantId,
      steps: OnboardingStepsSchema.parse(row.steps),
      runs: row.runs,
    };
  }

  async findRun(tenantId: string): Promise<RunRow | null> {
    const res = await this.pool.query(
      `SELECT "id", "tenantId", "steps", "runs" FROM "OnboardingRun" WHERE "tenantId" = $1`,
      [tenantId],
    );
    return res.rows[0] ? this.toRun(res.rows[0]) : null;
  }

  async openRun(tenantId: string, now: Date): Promise<RunRow> {
    // El candado de `withRunLock` garantiza un solo escritor: select y luego insert/update.
    return this.tx(async (client) => {
      const found = await client.query(
        `SELECT "id", "tenantId", "steps", "runs" FROM "OnboardingRun" WHERE "tenantId" = $1`,
        [tenantId],
      );
      if (found.rows[0]) {
        const updated = await client.query(
          `UPDATE "OnboardingRun" SET "runs" = "runs" + 1, "updatedAt" = $2 WHERE "id" = $1
           RETURNING "id", "tenantId", "steps", "runs"`,
          [found.rows[0].id, now],
        );
        return this.toRun(updated.rows[0]);
      }
      const created = await client.query(
        `INSERT INTO "OnboardingRun" ("tenantId", "steps", "runs", "startedAt", "updatedAt")
         VALUES ($1, $2::jsonb, 1, $3, $3) RETURNING "id", "tenantId", "steps", "runs"`,
        [tenantId, JSON.stringify(initialOnboardingSteps()), now],
      );
      return this.toRun(created.rows[0]);
    });
  }

  async saveSteps(
    runId: string,
    steps: OnboardingSteps,
    now: Date,
    finished: boolean,
  ): Promise<void> {
    OnboardingStepsSchema.parse(steps);
    await this.pool.query(
      `UPDATE "OnboardingRun" SET "steps" = $2::jsonb, "updatedAt" = $3, "finishedAt" = $4 WHERE "id" = $1`,
      [runId, JSON.stringify(steps), now, finished ? now : null],
    );
  }

  async readSiteDraft(tenantId: string): Promise<unknown> {
    const res = await this.pool.query<{ draftConfig: unknown }>(
      `SELECT "draftConfig" FROM "TenantSite" WHERE "tenantId" = $1`,
      [tenantId],
    );
    return res.rows[0]?.draftConfig ?? null;
  }

  async writeSiteDraft(tenantId: string, config: TenantSite): Promise<void> {
    await this.pool.query(
      `INSERT INTO "TenantSite" ("tenantId", "draftConfig") VALUES ($1, $2::jsonb)
       ON CONFLICT ("tenantId") DO UPDATE SET "draftConfig" = EXCLUDED."draftConfig", "updatedAt" = now()`,
      [tenantId, JSON.stringify(config)],
    );
  }

  async saveSecrets(
    tenantId: string,
    secrets: { revalidateSecretEnc?: string; siteApiKeyEnc?: string },
  ): Promise<void> {
    await this.tx(
      (client) =>
        client.query(
          `UPDATE "Tenant" SET "revalidateSecretEnc" = COALESCE($2, "revalidateSecretEnc"),
             "siteApiKeyEnc" = COALESCE($3, "siteApiKeyEnc"), "updatedAt" = now() WHERE "id" = $1`,
          [tenantId, secrets.revalidateSecretEnc ?? null, secrets.siteApiKeyEnc ?? null],
        ),
      true,
    );
  }

  async saveVercelProject(tenantId: string, projectId: string): Promise<void> {
    await this.tx(
      (client) =>
        client.query(
          `UPDATE "Tenant" SET "vercelProjectId" = $2, "updatedAt" = now() WHERE "id" = $1`,
          [tenantId, projectId],
        ),
      true,
    );
  }

  async inviteOwner(input: InviteOwnerInput): Promise<{ resourceId: string; created: boolean }> {
    const emailNorm = input.email.trim().toLowerCase();
    return this.tx(async (client) => {
      const owner = await client.query<{ id: string }>(
        `SELECT "id" FROM "User" WHERE "tenantId" = $1 AND "role" = 'owner' LIMIT 1`,
        [input.tenantId],
      );
      if (owner.rows[0]) return { resourceId: owner.rows[0].id, created: false };

      const pending = await client.query<{ id: string; emailNorm: string }>(
        `SELECT "id", "emailNorm" FROM "Invitation"
         WHERE "tenantId" = $1 AND "role" = 'owner' AND "acceptedAt" IS NULL AND "expiresAt" > now() LIMIT 1`,
        [input.tenantId],
      );
      let invitationId: string;
      let created = false;
      if (pending.rows[0]) {
        if (pending.rows[0].emailNorm !== emailNorm) {
          throw new StepError(
            "OWNER_INVITATION_CONFLICT",
            "Ya hay una invitacion pendiente del dueño con otro email; cancelela desde el backoffice y reintente",
          );
        }
        invitationId = pending.rows[0].id;
      } else {
        // Hash PROVISIONAL (nadie conoce el token): el token real lo genera el handler del email al enviar
        // (`issueInvitationToken`), porque el outbox no puede llevar el token ni el email.
        const provisional = createHash("sha256").update(randomBytes(32)).digest("hex");
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO "Invitation" ("tenantId", "emailNorm", "name", "role", "tokenHash", "expiresAt")
           VALUES ($1, $2, $3, 'owner', $4, $5) RETURNING "id"`,
          [input.tenantId, emailNorm, input.name, provisional, input.expiresAt],
        );
        invitationId = inserted.rows[0]!.id;
        created = true;
      }
      // Misma forma que `enqueue()` de la API: clave prefijada con el tenant, solo IDs en el payload.
      await client.query(
        `INSERT INTO "OutboxJob" ("tenantId", "type", "payload", "idempotencyKey", "status", "nextRunAt")
         VALUES ($1, 'email', $2::jsonb, $3, 'pending', now()) ON CONFLICT ("idempotencyKey") DO NOTHING`,
        [
          input.tenantId,
          JSON.stringify({ template: "user_invitation", invitationId }),
          `${input.tenantId}:${input.idempotencyKey}`,
        ],
      );
      return { resourceId: invitationId, created };
    });
  }

  async readEmailDomainStatus(tenantId: string): Promise<string | null> {
    const res = await this.pool.query<{ emailDomainStatus: string | null }>(
      `SELECT "emailDomainStatus" FROM "Tenant" WHERE "id" = $1`,
      [tenantId],
    );
    return res.rows[0]?.emailDomainStatus ?? null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  /** Para `release.pg.ts`: comparte el pool. */
  get connectionPool(): pg.Pool {
    return this.pool;
  }
}
