import { Client } from "pg";
import type { QueryResultRow } from "pg";

/**
 * Acceso de LECTURA/preparacion a la base de la corrida, con el rol `migrator` (BYPASSRLS). Solo se usa
 * para (a) verificar el efecto en datos de lo que hizo la app, (b) preparar un estado que la app todavia
 * no sabe producir (p. ej. el token de un email que aun no se envia, ver `tokens.ts`) y (c) comprobar
 * que el tenant B no cambio. Las aserciones sobre la aplicacion se hacen siempre por la interfaz o la API.
 */
export class TestDb {
  private constructor(private readonly client: Client) {}

  static async connect(migratorUri: string): Promise<TestDb> {
    const client = new Client({ connectionString: migratorUri });
    await client.connect();
    return new TestDb(client);
  }

  async rows<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    return (await this.client.query<T>(sql, params)).rows;
  }

  async one<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T> {
    const rows = await this.rows<T>(sql, params);
    if (rows.length !== 1) throw new Error(`Se esperaba 1 fila y hubo ${rows.length}: ${sql}`);
    return rows[0]!;
  }

  /**
   * Escribe como lo hace el backoffice: en una transaccion con `app.role = 'superadmin'` (D20). El trigger de `Tenant`
   * (`tenant_protect_columns`, migracion 042) deja cambiar columnas administrativas (`siteUrl`, `status`, ...) solo a ese
   * contexto; la prueba lo usa con la conexion del migrador, sin tocar el trigger ni dar mas privilegios a `app`.
   */
  async execAsSuperadmin(sql: string, params: unknown[] = []): Promise<void> {
    await this.client.query("BEGIN");
    try {
      await this.client.query("SELECT set_config('app.role', 'superadmin', true)");
      await this.client.query(sql, params);
      await this.client.query("COMMIT");
    } catch (error) {
      await this.client.query("ROLLBACK");
      throw error;
    }
  }

  async count(sql: string, params: unknown[] = []): Promise<number> {
    const row = await this.one<{ n: string }>(`SELECT count(*)::text AS n FROM (${sql}) q`, params);
    return Number(row.n);
  }

  async exec(sql: string, params: unknown[] = []): Promise<void> {
    await this.client.query(sql, params);
  }

  /**
   * Huella de todo lo que un tenant tiene en las tablas que los flujos de M1 pueden tocar. Dos huellas
   * iguales = el tenant no cambio. De `RefreshToken` solo cuenta cuantas sesiones/rotaciones revocadas hay
   * (iniciar sesion en B crea filas nuevas, pero ninguna prueba de A debe revocar nada de B).
   */
  async fingerprint(tenantId: string): Promise<string> {
    const tables = ["User", "Invitation", "PasswordResetToken", "OutboxJob", "AuditLog"];
    const parts: unknown[] = [];
    for (const table of tables) {
      parts.push(
        await this.rows(
          `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t."id"), '[]'::jsonb) AS rows
           FROM "${table}" t WHERE t."tenantId" = $1`,
          [tenantId],
        ),
      );
    }
    parts.push(
      await this.rows(
        `SELECT count(*)::int AS revoked FROM "RefreshToken"
         WHERE "tenantId" = $1 AND "revokedAt" IS NOT NULL`,
        [tenantId],
      ),
    );
    return JSON.stringify(parts);
  }

  async end(): Promise<void> {
    await this.client.end();
  }
}
