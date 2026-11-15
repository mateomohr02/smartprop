import { DEPLOYMENT_STATUSES, type DeploymentStatus, type SmokeResult } from "@smartprop/shared";
import pg from "pg";
import type { DeploymentRow, ReleaseStore, ReleaseTenant } from "./release.js";

/**
 * `Deployment` con el rol de migraciones. Columnas esperadas (pedido de contrato a M9-02):
 *   "Deployment" ("id" uuid PK, "tenantId" uuid FK, "version" text, "wave" int, "status" text,
 *                 "startedAt" timestamptz, "finishedAt" timestamptz NULL, "smoke" jsonb NULL, "rolledBackTo" text NULL)
 * con unicidad (tenantId, version). La rama no se guarda: sale de la tanda (`releaseBranchForWave`).
 */
export class PgReleaseStore implements ReleaseStore {
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 2 });
  }

  async listReleasableTenants(): Promise<ReleaseTenant[]> {
    const res = await this.pool.query<{ id: string; slug: string; wave: string | number | null }>(
      `SELECT "id", "slug", "wave" FROM "Tenant"
       WHERE "status" = 'active' AND "vercelProjectId" IS NOT NULL ORDER BY "slug"`,
    );
    return res.rows.map((r) => ({ id: r.id, slug: r.slug, wave: Number(r.wave ?? 1) }));
  }

  private toRow(r: {
    id: string;
    tenantId: string;
    slug: string;
    version: string;
    wave: number;
    status: string;
  }): DeploymentRow {
    const status = (DEPLOYMENT_STATUSES as readonly string[]).includes(r.status)
      ? (r.status as DeploymentStatus)
      : "failed";
    return {
      id: r.id,
      tenantId: r.tenantId,
      tenantSlug: r.slug,
      version: r.version,
      wave: Number(r.wave),
      status,
    };
  }

  async listDeployments(version: string): Promise<DeploymentRow[]> {
    const res = await this.pool.query(
      `SELECT d."id", d."tenantId", t."slug", d."version", d."wave", d."status"
       FROM "Deployment" d JOIN "Tenant" t ON t."id" = d."tenantId" WHERE d."version" = $1 ORDER BY t."slug"`,
      [version],
    );
    return res.rows.map((r) => this.toRow(r));
  }

  async insertDeployment(
    tenantId: string,
    version: string,
    wave: number,
    now: Date,
  ): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO "Deployment" ("tenantId", "version", "wave", "status", "startedAt")
       SELECT $1, $2, $3, 'pending', $4
       WHERE NOT EXISTS (SELECT 1 FROM "Deployment" WHERE "tenantId" = $1 AND "version" = $2)`,
      [tenantId, version, wave, now],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async findDeployment(version: string, slug: string): Promise<DeploymentRow | null> {
    const res = await this.pool.query(
      `SELECT d."id", d."tenantId", t."slug", d."version", d."wave", d."status"
       FROM "Deployment" d JOIN "Tenant" t ON t."id" = d."tenantId" WHERE d."version" = $1 AND t."slug" = $2`,
      [version, slug],
    );
    return res.rows[0] ? this.toRow(res.rows[0]) : null;
  }

  async updateDeployment(
    id: string,
    patch: { status: DeploymentStatus; smoke: SmokeResult | null; rolledBackTo: string | null },
    now: Date,
    finished: boolean,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE "Deployment" SET "status" = $2, "smoke" = COALESCE($3::jsonb, "smoke"),
         "rolledBackTo" = COALESCE($4, "rolledBackTo"), "finishedAt" = $5 WHERE "id" = $1`,
      [
        id,
        patch.status,
        patch.smoke === null ? null : JSON.stringify(patch.smoke),
        patch.rolledBackTo,
        finished ? now : null,
      ],
    );
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
