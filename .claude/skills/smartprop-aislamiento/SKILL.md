---
name: smartprop-aislamiento
description: Cómo implementar y probar el aislamiento entre inmobiliarias (tenants) en SmartProp - guard del ORM que falla cerrado, Row-Level Security con FORCE en todas las tablas de tenant, transacción por request y por job con SET LOCAL, roles de base de datos, acceso de superadmin y de jobs system (D20), y la suite de aislamiento bloqueante. Usar siempre que se cree o modifique un modelo, migración, endpoint, job, consulta o caché que toque datos de un tenant, o al revisar seguridad multi-tenant.
---

# Aislamiento entre tenants

Requisito crítico del proyecto (D18, D20). Defensa en profundidad de 7 capas: `docs/seguridad-validacion.md` §2.1. Si una capa falla por un bug, la siguiente lo frena. **Ninguna capa reemplaza a otra.**

## Checklist por cambio

- [ ] La tabla nueva de tenant tiene `tenantId UUID NOT NULL`, índice compuesto que empieza por `tenantId`, **política RLS y `FORCE ROW LEVEL SECURITY`** en la misma migración.
- [ ] El modelo de Sequelize está registrado como modelo de tenant (el guard lo protege).
- [ ] El servicio obtiene el `tenantId` del contexto de la request o del job, **nunca** del body, la URL ni headers del navegador.
- [ ] Un recurso de otro tenant responde **404**.
- [ ] Las claves de caché y los tags de revalidación incluyen el `tenantId`.
- [ ] Los archivos van a la carpeta del tenant en Cloudinary, con la firma restringida a esa carpeta.
- [ ] El job abre una transacción por tenant con su `app.tenant_id`.
- [ ] La suite de aislamiento cubre la ruta o el job nuevo (si no, falla sola: se genera desde el registro de rutas y de jobs).

## Implementación de referencia

### Roles de base de datos
- `migrator`: dueño de las tablas; solo lo usan las migraciones.
- `app`: lo usan la API y el worker. **No es dueño** de las tablas (si lo fuera, RLS no se aplicaría sin `FORCE`). Sin `BYPASSRLS`, sin `DROP`/`TRUNCATE`/`ALTER`. En `AuditLog`, solo `INSERT` y `SELECT`.
- `readonly`: consultas de soporte sobre vistas sin datos personales.

### Política RLS por tabla de tenant
```sql
ALTER TABLE "Lead" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Lead" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "Lead"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
```
Sin `app.tenant_id` fijado, `current_setting(..., true)` es nulo y la política no devuelve filas: **falla cerrada** (SEC-10).

### Superadmin y jobs `system` (D20)
- Solo en las tablas que el backoffice necesita (`Tenant`, `Subscription`, `Payment`, `TenantSite` y versiones, `TenantFeature`, `Deployment`, `OnboardingRun`, `ErrorLog`, `OutboxJob`, `AuditLog`, catálogos):
```sql
CREATE POLICY superadmin_read ON "TenantSite" FOR SELECT
  USING (current_setting('app.role', true) = 'superadmin');
```
- **Nunca** una política de superadmin en `Contact`, `Lead`, `LeadActivity`, `Visit`, `Consent` (SEC-11).
- `system` solo puede listar `Tenant` y `Subscription`. Para trabajar con los datos de un tenant, el job abre su transacción con ese `app.tenant_id` (SEC-12).
- `app.role` lo fija únicamente el middleware, después de autenticar (superadmin con 2FA) o al iniciar un job. Nunca desde un dato del request.

### Contexto por request y por job
- Un middleware abre una transacción por request autenticado o firmado y ejecuta `SET LOCAL app.tenant_id = $1` (y `SET LOCAL app.role` cuando corresponde) antes de cualquier consulta. La transacción viaja en un contexto asíncrono (`AsyncLocalStorage` / CLS de Sequelize) para que todas las consultas la usen.
- `SET LOCAL` se descarta al terminar la transacción: **no se filtra a la siguiente request** que use la misma conexión del pool.
- El worker hace lo mismo por cada job o por cada tenant que procesa.

### Consultas antes de conocer el tenant (D20 ampliada)
Login, refresh, aceptar invitación, recuperar contraseña y verificar la firma del sitio necesitan una fila **antes** de saber el tenant. Con RLS no hay otra vía: se usan **solo** estas cinco funciones.

```sql
CREATE FUNCTION auth_lookup_user_by_email(p_email_norm text)
RETURNS TABLE (id uuid, tenant_id uuid, role text, password_hash text, requires_totp boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u."tenantId", u.role, u."passwordHash", (u.role = 'superadmin')
  FROM "User" u
  WHERE u."emailNorm" = p_email_norm AND u."isActive" = true
  LIMIT 1
$$;
ALTER FUNCTION auth_lookup_user_by_email(text) OWNER TO migrator;
REVOKE ALL ON FUNCTION auth_lookup_user_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_lookup_user_by_email(text) TO app;
```
Mismo patrón para `auth_lookup_refresh_token(token_hash)`, `auth_lookup_invitation(token_hash)`, `auth_lookup_password_reset(token_hash)` y `site_lookup_key(tenant_id)`.

Reglas:
- Igualdad exacta sobre una clave única, `LIMIT 1`, solo las columnas necesarias, **sin escrituras**.
- `SET search_path` fijo siempre (sin eso, una función `SECURITY DEFINER` se puede secuestrar).
- Solo las llaman el módulo `auth` y `validateSiteSignature` (regla de lint).
- Apenas se conoce el tenant: transacción con `SET LOCAL app.tenant_id` y todo lo demás bajo RLS. Superadmin: `app.role = 'superadmin'` recién después del 2FA.
- Email inexistente: comparar igual contra un hash ficticio y responder el mismo error genérico.
- Rate limit del login **antes** de la búsqueda, en `LoginRateLimit` (global, solo hashes).

### Guard del ORM
- Hook `beforeFind` / `beforeCount` / `beforeUpdate` / `beforeDestroy` / `beforeBulk*` en los modelos de tenant: si la consulta no incluye `tenantId` en el `where` (o el valor no coincide con el del contexto), **lanza un error**. No devuelve "todo".
- Es la capa que detecta el bug en desarrollo; RLS es la que lo frena en producción.

## Suite de aislamiento (bloqueante)

En `apps/api/test/isolation/`, con Postgres real y dos tenants sembrados:
1. **SEC-01 generado:** recorre el registro de rutas del panel. Para cada ruta con un recurso, un usuario de A pide el ID de un recurso de B → 404 y el cuerpo no contiene datos de B. Las rutas de listado no devuelven filas de B. **Una ruta sin caso hace fallar la suite.**
2. **SEC-02:** request público firmado con la clave de A declarando el `TENANT_ID` de B → 401.
3. **SEC-09 / SEC-12:** cada job registrado se corre para A con datos de B presentes; se verifica que B no cambió.
4. **SEC-10:** con el rol `app` y sin `app.tenant_id`, cada tabla de tenant devuelve 0 filas.
5. **SEC-11:** con `app.role = 'superadmin'`, `Contact`, `Lead`, `LeadActivity`, `Visit` y `Consent` devuelven 0 filas.
6. **Catálogo:** una consulta a `pg_class` / `pg_policies` falla si una tabla con columna `tenantId` no tiene RLS habilitado y forzado.
7. **SEC-13:** `pg_proc` con `prosecdef = true` contiene exactamente las cinco funciones de D20 ampliada; ninguna ejecutable por `PUBLIC`; con clave inexistente, `%` o vacía devuelven 0 filas y nunca más de 1.
8. **SEC-14:** tokens de refresh, invitación y recuperación del tenant A no leen ni modifican nada de B; login con email inexistente responde igual que con contraseña incorrecta.

### Actualización (M1-03 y segunda ampliación de D20)
- **La política `tenant_isolation` solo vale para el contexto de tenant plano** (`app.role` vacío): no aplica a `superadmin` ni a `system`, aunque tengan `app.tenant_id`. Para tablas nuevas usá `tenantIsolationPolicy()` de `apps/api/src/db/rls.ts`, no el SQL a mano de arriba.
- El superadmin **nunca** fija `app.tenant_id`. Para auditar una acción sobre un tenant usa `app.audit_tenant_id` (solo habilita INSERT en `AuditLog`). `app.user_id` lo fija el middleware tras el 2FA y habilita únicamente las filas propias del superadmin (`User`, `RefreshToken` con `tenantId` nulo).
- Filas con `tenantId` nulo (`AuditLog`, `ErrorLog`, `OutboxJob`): `system` y `superadmin` solo INSERTAN (sin `RETURNING`); el superadmin lee; nadie actualiza.
- El worker procesa un tenant por transacción; no hay lectura de `OutboxJob` entre tenants.
- `Tenant`: el rol del tenant solo puede cambiar `legalName`, `cuit`, `brokerLicense` (trigger `tenant_protect_columns`); el resto es del superadmin.
- SEC-15: el superadmin, con o sin contexto de auditoría, no lee ni escribe `User`, `RefreshToken`, `Invitation` ni `PasswordResetToken` de un tenant.

## Errores comunes que esta skill evita

- Usar el usuario dueño de las tablas para la API (RLS no aplica sin `FORCE`).
- `SET` en lugar de `SET LOCAL` (el tenant queda pegado a la conexión del pool).
- Consultas fuera de la transacción del contexto (por ejemplo, en un `setTimeout` o un evento) que corren sin `app.tenant_id`.
- Responder 403 ante un recurso de otro tenant (revela que existe).
- Cachear una respuesta sin el `tenantId` en la clave.
- Resolver el login con un rol que lea toda la tabla `User` o con una tabla de identidad fuera de RLS (usar las funciones de búsqueda puntual).
- Crear una función `SECURITY DEFINER` sin `SET search_path` o que acepte comodines.
- Seguir trabajando dentro de la función privilegiada en lugar de volver a la transacción con `app.tenant_id`.
