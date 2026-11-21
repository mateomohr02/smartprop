import {
  ApiFailSchema,
  LocationSearchResultDtoSchema,
  type LocationSearchResultDto,
} from "@smartprop/shared";
import { expect } from "../fixtures";
import { envelope, type Api, type ApiResult } from "./api";
import type { TestDb } from "./db";
import { sharedAccessToken } from "./session-cache";
import { totpFor } from "./totp";
import type { World, WorldUser } from "./world";

/**
 * Ayudas de E2E-08 (catalogo de ubicaciones, L13): sesiones reales por `POST /auth/login` (y 2FA para el
 * superadmin), busqueda, alta de barrios y llamadas al backoffice. Todo por la API: P3 y el backoffice B3
 * todavia no tienen pantallas (llegan en M3/M9).
 */

/**
 * Sesion de una cuenta: el access token se comparte entre archivos y procesos de la corrida (`support/session-cache.ts`) y
 * solo se vuelve a iniciar sesion cuando le quedan menos de 2 min de vida. Cada login con contrasena cuenta para el
 * presupuesto de `support/login-budget.ts`: no se loguee a mano con `api.login` solo para obtener un token.
 */
export async function loginAs(api: Api, world: World, user: WorldUser): Promise<string> {
  return sharedAccessToken(user.email, async () => {
    const { result, access } = await api.login(user.email, world.password);
    expect(result.status, `login de ${user.email}`).toBe(200);
    expect(access).not.toBe("");
    return access;
  });
}

/** Sesion del superadmin dedicado a la prueba `key` (contrasena + 2FA con el secreto sembrado). */
export async function adminLogin(
  api: Api,
  world: World,
  key: keyof World["catalogAdmins"] & string,
): Promise<string> {
  const admin = world.catalogAdmins[key];
  if (!admin) throw new Error(`No hay superadmin sembrado para "${key}"`);
  return sharedAccessToken(admin.email, async () => {
    const first = await api.login(admin.email, world.password);
    expect(first.result.status).toBe(200);
    expect(first.challenge).not.toBe("");
    expect(first.access, "el primer paso del superadmin no abre sesion").toBe("");
    const second = await api.post("/api/v1/auth/login/2fa", {
      cookie: `sp_2fa=${first.challenge}`,
      data: { code: totpFor(admin.totpSecretBase32) },
    });
    expect(second.status).toBe(200);
    const access = second.setCookies.sp_access?.value ?? "";
    expect(access).not.toBe("");
    return access;
  });
}

/** Un 4xx cumple el contrato de error de `@smartprop/shared`. */
export function expectFail(result: ApiResult, status: number, code?: string): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  const parsed = ApiFailSchema.safeParse(result.body);
  expect(parsed.success, JSON.stringify(result.body)).toBe(true);
  if (code) expect(envelope(result).code).toBe(code);
}

export async function search(
  api: Api,
  token: string,
  q: string,
  extra: Record<string, string> = {},
): Promise<LocationSearchResultDto[]> {
  const query = new URLSearchParams({ q, ...extra });
  const result = await api.get(`/api/v1/catalog/locations?${query.toString()}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return (envelope(result).data as unknown[]).map((row) =>
    LocationSearchResultDtoSchema.parse(row),
  );
}

/** Localidad del snapshot por nombre y provincia (la busca por la API, como lo haria la interfaz). */
export async function findLocality(
  api: Api,
  token: string,
  name: string,
  province: string,
): Promise<LocationSearchResultDto> {
  const hits = await search(api, token, name, { kind: "locality", limit: "50" });
  const found = hits.filter((hit) => hit.name === name && hit.path[2] === province);
  expect(found, `localidad ${name} (${province})`).toHaveLength(1);
  return found[0]!;
}

export function propose(
  api: Api,
  token: string,
  localityId: string,
  name: string,
  extra: Record<string, unknown> = {},
): Promise<ApiResult> {
  return api.post("/api/v1/catalog/neighborhoods", { token, data: { localityId, name, ...extra } });
}

/** Barrios de una localidad (por `path`) que devuelve la busqueda de `q`. */
export async function neighborhoodsIn(
  api: Api,
  token: string,
  q: string,
  localityName: string,
): Promise<LocationSearchResultDto[]> {
  const hits = await search(api, token, q, { kind: "neighborhood", limit: "50" });
  return hits.filter((hit) => hit.path[1] === localityName);
}

export const REVIEWS = "/api/v1/admin/catalog/reviews";
export const adminAction = (id: string, name: "approve" | "correct" | "merge"): string =>
  `/api/v1/admin/catalog/${id}/${name}`;

export interface NeighborhoodRow {
  readonly reviewStatus: string;
  readonly createdByTenantId: string | null;
  readonly aliasOfId: string | null;
  readonly name: string;
  readonly slug: string;
}

export const neighborhoodRow = (db: TestDb, id: string): Promise<NeighborhoodRow> =>
  db.one<NeighborhoodRow>(
    `SELECT "reviewStatus","createdByTenantId","aliasOfId","name","slug" FROM "Neighborhood" WHERE "id" = $1`,
    [id],
  );

/** Trabajos `admin_alert` de un barrio (solo ids: el outbox no guarda datos personales). */
export const alertJobs = (db: TestDb, neighborhoodId: string) =>
  db.rows<{ tenantId: string | null; payload: Record<string, unknown>; idempotencyKey: string }>(
    `SELECT "tenantId","payload","idempotencyKey" FROM "OutboxJob"
     WHERE "type" = 'admin_alert' AND "payload"->>'neighborhoodId' = $1`,
    [neighborhoodId],
  );

/** Huella del catalogo de un tenant: sus barrios y sus avisos al superadmin (lo que el alta de barrios escribe). */
export async function catalogFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const barrios = await db.rows(
    `SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n."id"), '[]'::jsonb) AS rows
     FROM "Neighborhood" n WHERE n."createdByTenantId" = $1`,
    [tenantId],
  );
  // Del outbox se compara lo que escribe quien encola (filas, payload, clave), no las columnas que
  // el worker actualiza al procesar los avisos propios de B en paralelo (attempts, status, nextRunAt…).
  const jobs = await db.rows(
    `SELECT coalesce(jsonb_agg(jsonb_build_object(
       'id', j."id", 'type', j."type", 'tenantId', j."tenantId", 'payload', j."payload",
       'idempotencyKey', j."idempotencyKey", 'createdAt', j."createdAt") ORDER BY j."id"), '[]'::jsonb) AS rows
     FROM "OutboxJob" j WHERE j."tenantId" = $1 AND j."type" = 'admin_alert'`,
    [tenantId],
  );
  return JSON.stringify([barrios, jobs]);
}
