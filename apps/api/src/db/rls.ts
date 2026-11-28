/**
 * Expresiones SQL de las politicas RLS (D18, D20). Toda migracion de una tabla de tenant nueva usa
 * `tenantIsolationPolicy()` para que la receta sea una sola.
 *
 * Los GUC (`app.*`) los fijan unicamente los helpers de `shared/tenancy` con `set_config(..., true)`:
 * - `app.tenant_id`: tenant del request o job. El superadmin NUNCA lo fija.
 * - `app.role`: '' (tenant), 'system' o 'superadmin'.
 * - `app.user_id`: usuario superadmin ya autenticado con 2FA (solo para sus propias filas).
 * - `app.audit_tenant_id`: tenant sobre el que el superadmin registra su `AuditLog` (solo INSERT).
 */
export const TENANT_EXPR = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;
export const ROLE_EXPR = `COALESCE(current_setting('app.role', true), '')`;
export const USER_EXPR = `NULLIF(current_setting('app.user_id', true), '')::uuid`;
export const AUDIT_TENANT_EXPR = `NULLIF(current_setting('app.audit_tenant_id', true), '')::uuid`;

/**
 * Condicion de aislamiento por tenant. Falla cerrada (sin `app.tenant_id` no hay filas) y solo vale para
 * el contexto de tenant plano: aunque alguien fije `app.tenant_id` junto a `app.role = 'superadmin'` o
 * 'system', esta politica no concede nada (D20, SEC-11).
 */
export function tenantIsolationCondition(column = "tenantId"): string {
  return `"${column}" = ${TENANT_EXPR} AND ${ROLE_EXPR} = ''`;
}

/** `ENABLE` + `FORCE` RLS y la politica `tenant_isolation` (USING y WITH CHECK) de una tabla con `tenantId`. */
export function tenantIsolationPolicy(table: string): string {
  return `
    ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON "${table}"
      USING (${tenantIsolationCondition()})
      WITH CHECK (${tenantIsolationCondition()});
  `;
}

/** Roles que escriben los indices globales (D47.4): el job `index-sync` (`system`) y la carga manual del backoffice (`superadmin`). */
export const INDEX_WRITER_ROLES = ["system", "superadmin"] as const;

/**
 * Receta `globalRls: "index"` (D47.4, D47.5, SEC-33): politicas de `IndexValue`, la UNICA tabla global de gestion. No lleva `tenantId`
 * ni datos de nadie (valores publicos del BCRA y el INDEC); un contexto de tenant tiene que LEERLA para calcular el ajuste de su
 * contrato, pero no escribirla. `ENABLE` + `FORCE` y tres politicas, sin funciones SECURITY DEFINER:
 *  - `index_select`: SELECT para todos los roles (tenant plano, `system`, `superadmin` o sin contexto);
 *  - `index_insert`: INSERT solo con `app.role` `system` o `superadmin`;
 *  - `index_update`: UPDATE con `USING (true)` y `WITH CHECK` por rol. Asi un UPDATE de un tenant plano no es un no-op silencioso
 *    sobre 0 filas: la fila nueva viola la politica y falla con 42501, como el INSERT (SEC-33).
 * No hay politica ni privilegio de DELETE. El disparador `index_value_guard` de la migracion 065 agrega la regla de origen (un valor
 * `manual` no lo pisa el job) como segunda capa.
 */
export function globalIndexPolicy(table: string): string {
  const writers = INDEX_WRITER_ROLES.map((role) => `'${role}'`).join(", ");
  return `
    ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
    CREATE POLICY index_select ON "${table}" FOR SELECT USING (true);
    CREATE POLICY index_insert ON "${table}" FOR INSERT WITH CHECK (${ROLE_EXPR} IN (${writers}));
    CREATE POLICY index_update ON "${table}" FOR UPDATE USING (true) WITH CHECK (${ROLE_EXPR} IN (${writers}));
  `;
}
