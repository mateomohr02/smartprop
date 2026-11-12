import { randomBytes } from "node:crypto";
import { ApiFailSchema, LoginResponseSchema, UserDtoSchema, type UserDto } from "@smartprop/shared";
import { expect, test } from "../fixtures";
import { envelope, type ApiResult } from "../support/api";
import { unknownId } from "../support/tokens";

/**
 * E2E-04 · L01 (recorrido de una request) y L12 (login) a nivel API, con sesiones reales obtenidas de
 * `POST /auth/login`. Cada prueba nombra la rama de L01 que recorre. Los recursos de B existen en la base
 * y B no debe cambiar. Son API (no navegador) porque el panel de M1 todavia no tiene pantallas de datos:
 * la interfaz solo pasa por estas mismas rutas en `e2e-04-login.spec.ts`.
 */
const junk = (): string => randomBytes(24).toString("base64url");

/** Un 4xx cumple el contrato de error de `@smartprop/shared` (`{ status: "fail", message, code? }`). */
function expectFail(result: ApiResult, status: number, code?: string): void {
  expect(result.status).toBe(status);
  const parsed = ApiFailSchema.safeParse(result.body);
  expect(parsed.success, JSON.stringify(result.body)).toBe(true);
  if (code) expect(envelope(result).code).toBe(code);
}

test.describe("E2E-04 · L01 · ramas de la API con sesiones reales", () => {
  test("E2E-04 · L01 · 401 sin token: sin Authorization, token inventado, firma alterada o esquema equivocado", async ({
    api,
    world,
  }) => {
    const { A } = world.tenants;
    const good = (await api.login(A.owner.email, world.password)).access;
    const [header, payload, signature] = good.split(".") as [string, string, string];
    const tampered = `${header}.${payload}.${signature.slice(0, -2)}${signature.endsWith("AA") ? "BB" : "AA"}`;

    for (const attempt of [
      { name: "sin Authorization", options: {} },
      { name: "token inventado", options: { token: junk() } },
      { name: "JWT con la firma alterada", options: { token: tampered } },
      { name: "JWT sin firma", options: { token: `${header}.${payload}.` } },
      {
        name: "esquema Basic",
        options: { headers: { authorization: `Basic ${junk()}` } },
      },
    ]) {
      for (const [method, path] of [
        ["GET", "/api/v1/users"],
        ["POST", "/api/v1/users"],
      ] as const) {
        const result = await api.call(method, path, attempt.options);
        expect(result.status, `${attempt.name} ${method} ${path}`).toBe(401);
        expectFail(result, 401, "UNAUTHORIZED");
      }
    }
    // Las rutas publicas de la API no piden sesion.
    expect((await api.get("/health")).status).toBe(200);
  });

  test("E2E-04 · L01 · 403 de rol: el agente no puede listar, invitar, editar, desactivar ni transferir (y nada cambia)", async ({
    api,
    world,
    db,
  }) => {
    const { A } = world.tenants;
    const agent = (await api.login(A.agent!.email, world.password)).access;
    const email = `no.deberia.${Date.now()}@example.com`;
    // `noSession` no lo muta ninguna otra prueba (corren en paralelo): su estado es estable.
    const target = A.extras.noSession!;

    const attempts: Array<[string, string, unknown?]> = [
      ["GET", "/api/v1/users"],
      ["POST", "/api/v1/users", { email, name: "No Deberia", role: "agent" }],
      ["PUT", `/api/v1/users/${target.id}`, { name: "Cambiado Por Agente" }],
      ["POST", `/api/v1/users/${target.id}/deactivate`],
      [
        "POST",
        "/api/v1/tenant/transfer-ownership",
        { userId: A.admin!.id, password: world.password },
      ],
    ];
    for (const [method, path, data] of attempts) {
      const result = await api.call(method, path, { token: agent, data });
      expect(result.status, `${method} ${path}`).toBe(403);
      expectFail(result, 403);
    }
    // El admin tampoco puede transferir la titularidad (solo el dueño).
    const admin = (await api.login(A.admin!.email, world.password)).access;
    const transfer = await api.post("/api/v1/tenant/transfer-ownership", {
      token: admin,
      data: { userId: A.agent!.id, password: world.password },
    });
    expectFail(transfer, 403);

    // Efecto en datos: ni invitacion, ni cambio de nombre, ni desactivacion, ni cambio de rol.
    expect(await db.count(`SELECT 1 FROM "Invitation" WHERE "emailNorm" = $1`, [email])).toBe(0);
    const row = await db.one<{ isActive: boolean; name: string }>(
      `SELECT "isActive","name" FROM "User" WHERE "id" = $1`,
      [target.id],
    );
    expect(row.isActive).toBe(true);
    expect(row.name).not.toBe("Cambiado Por Agente");
    expect(
      await db.count(`SELECT 1 FROM "User" WHERE "tenantId" = $1 AND "role" = 'owner'`, [A.id]),
    ).toBe(1);
  });

  for (const key of ["blocked", "siteSuspended", "canceled", "pastDue"] as const) {
    test(`E2E-04 · L01 · 403 SUBSCRIPTION_BLOCKED según el estado de la suscripción (${key})`, async ({
      api,
      world,
    }) => {
      const tenant = world.tenants[key];
      const login = await api.login(tenant.owner.email, world.password);
      // L12: el login entra siempre; el estado viaja en la sesion.
      expect(login.result.status).toBe(200);
      const session = LoginResponseSchema.parse(envelope(login.result).data);
      expect(session.requiresTwoFactor).toBe(false);
      if (!session.requiresTwoFactor) expect(session.session.tenant?.status).toBe(tenant.status);

      const result = await api.get("/api/v1/users", { token: login.access });
      if (key === "pastDue") {
        // active / past_due: el panel sigue abierto.
        expect(result.status).toBe(200);
      } else {
        expectFail(result, 403, "SUBSCRIPTION_BLOCKED");
      }
    });
  }

  test("E2E-04 · L01 · 422 de validación con el detalle por campo, y el tenantId del body se ignora", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const owner = (await api.login(A.owner.email, world.password)).access;
    const email = `valida.${Date.now()}@example.com`;

    const bad = await api.post("/api/v1/users", {
      token: owner,
      data: { email: "no-es-un-email", name: "", role: "owner" },
    });
    expectFail(bad, 422, "VALIDATION_ERROR");
    const fields = (envelope(bad).errors ?? []).map((error) => error.field).sort();
    expect(fields).toEqual(["email", "name", "role"]);
    // Sin cuerpo tambien es 422, y nada se creo.
    expectFail(await api.post("/api/v1/users", { token: owner }), 422, "VALIDATION_ERROR");
    expect(await db.count(`SELECT 1 FROM "Invitation" WHERE "emailNorm" = $1`, [email])).toBe(0);

    // tenantId solo sale de la sesion: uno declarado en el body no mueve la invitacion a B.
    const forged = await api.post("/api/v1/users", {
      token: owner,
      data: { email, name: "Valida Prueba", role: "agent", tenantId: B.id },
    });
    expect([201, 422]).toContain(forged.status);
    const stored = await db.rows<{ tenantId: string }>(
      `SELECT "tenantId" FROM "Invitation" WHERE "emailNorm" = $1`,
      [email],
    );
    for (const row of stored) expect(row.tenantId).toBe(A.id);
    expect(
      await db.count(`SELECT 1 FROM "Invitation" WHERE "tenantId" = $1 AND "emailNorm" = $2`, [
        B.id,
        email,
      ]),
    ).toBe(0);
  });

  test("E2E-04 · L01 · 404 en vez de 403 para recursos de otro tenant: igual que un ID inexistente, sin datos de B, y B no cambia", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const owner = (await api.login(A.owner.email, world.password)).access;
    const victim = B.agent!;

    const ghost = unknownId();
    const calls: Array<[string, (id: string) => string, unknown?]> = [
      ["PUT", (id) => `/api/v1/users/${id}`, { name: "Tomado Por A" }],
      ["POST", (id) => `/api/v1/users/${id}/deactivate`],
    ];
    for (const [method, path, data] of calls) {
      const foreign = await api.call(method, path(victim.id), { token: owner, data });
      const missing = await api.call(method, path(ghost), { token: owner, data });
      expectFail(foreign, 404);
      // Indistinguible de un recurso que no existe: mismo estado y mismo cuerpo.
      expect(foreign.status).toBe(missing.status);
      expect(foreign.body).toEqual(missing.body);
      expect(JSON.stringify(foreign.body)).not.toContain(victim.email);
      expect(JSON.stringify(foreign.body)).not.toContain(B.id);
    }

    // El listado de A nunca trae filas de B.
    const list = await api.get("/api/v1/users", { token: owner });
    expect(list.status).toBe(200);
    const users = (envelope(list).data as unknown[]).map((row) => UserDtoSchema.parse(row));
    expect(users.length).toBeGreaterThan(0);
    for (const user of users) expect(user.tenantId).toBe(A.id);
    const emails = users.map((user: UserDto) => user.email);
    expect(emails).toContain(A.owner.email);
    for (const user of [B.owner, B.admin!, B.agent!]) expect(emails).not.toContain(user.email);

    // Y a la inversa: B tampoco ve a A.
    const ownerB = (await api.login(B.owner.email, world.password)).access;
    const listB = await api.get("/api/v1/users", { token: ownerB });
    expect(
      (envelope(listB).data as unknown[]).every(
        (row) => UserDtoSchema.parse(row).tenantId === B.id,
      ),
    ).toBe(true);
    const crossed = await api.post(`/api/v1/users/${A.agent!.id}/deactivate`, { token: ownerB });
    expectFail(crossed, 404);

    // B intacto: usuarios activos, mismos nombres y roles.
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L01 · 409 de conflicto: email ya registrado en la inmobiliaria, desactivar al titular, desactivarse a sí mismo", async ({
    api,
    world,
    db,
  }) => {
    const { A } = world.tenants;
    const owner = (await api.login(A.owner.email, world.password)).access;
    const admin = (await api.login(A.admin!.email, world.password)).access;

    const duplicate = await api.post("/api/v1/users", {
      token: owner,
      data: { email: A.agent!.email, name: "Duplicado Prueba", role: "agent" },
    });
    expectFail(duplicate, 409, "CONFLICT");
    expectFail(await api.post(`/api/v1/users/${A.owner.id}/deactivate`, { token: admin }), 409);
    expectFail(await api.post(`/api/v1/users/${A.admin!.id}/deactivate`, { token: admin }), 409);
    expectFail(
      await api.put(`/api/v1/users/${A.owner.id}`, { token: admin, data: { role: "agent" } }),
      409,
    );
    const stillThere = await db.one<{ isActive: boolean; role: string }>(
      `SELECT "isActive","role" FROM "User" WHERE "id" = $1`,
      [A.owner.id],
    );
    expect(stillThere).toEqual({ isActive: true, role: "owner" });
  });

  test("E2E-04 · RF-14 · SEC-05 · desactivar a un usuario con sesión viva: su access, su refresh y su login mueren", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const target = A.extras.disposable!;
    const owner = (await api.login(A.owner.email, world.password)).access;

    const session = await api.login(target.email, world.password);
    expect(session.result.status).toBe(200);
    // Con sesion viva el agente existe para la API (403 por rol, no 401).
    expect((await api.get("/api/v1/users", { token: session.access })).status).toBe(403);

    const deactivated = await api.post(`/api/v1/users/${target.id}/deactivate`, { token: owner });
    expect(deactivated.status).toBe(200);
    const dto = UserDtoSchema.parse(envelope(deactivated).data);
    expect(dto).toMatchObject({ id: target.id, tenantId: A.id, isActive: false });

    expectFail(await api.get("/api/v1/users", { token: session.access }), 401, "UNAUTHORIZED");
    const refresh = await api.post("/api/v1/auth/refresh", {
      cookie: `sp_refresh=${session.refresh}`,
    });
    expectFail(refresh, 401);
    // Sin sesion viva, y el login de la cuenta desactivada es indistinguible de una contraseña incorrecta.
    const login = await api.login(target.email, world.password);
    const wrong = await api.login(target.email, `${junk()}Aa1`);
    expect(login.result.status).toBe(401);
    expect(login.result.body).toEqual(wrong.result.body);
    expect(Object.keys(login.result.setCookies)).toEqual([]);

    expect(
      await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1 AND "revokedAt" IS NULL`, [
        target.id,
      ]),
    ).toBe(0);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L12 · login por la API: credenciales inválidas indistinguibles (estado, cuerpo y cookies) y respuesta de éxito conforme al contrato", async ({
    api,
    world,
  }) => {
    const { A } = world.tenants;
    const unknown = await api.login(`fantasma.${Date.now()}@example.com`, `${junk()}Aa1`);
    const wrong = await api.login(A.extras.noSession!.email, `${junk()}Aa1`);
    expect(unknown.result.status).toBe(401);
    expect(wrong.result.status).toBe(401);
    expect(unknown.result.body).toEqual(wrong.result.body);
    expect(Object.keys(unknown.result.setCookies)).toEqual([]);
    expect(Object.keys(wrong.result.setCookies)).toEqual([]);
    expectFail(unknown.result, 401, "UNAUTHORIZED");

    // Cuerpo mal formado: 422 (no se llega a mirar al usuario).
    expectFail(
      await api.post("/api/v1/auth/login", { data: { email: "no-es-email", password: "" } }),
      422,
      "VALIDATION_ERROR",
    );

    // Exito: contrato, redireccion por rol y cookies httpOnly sin tokens en el cuerpo.
    for (const [user, home] of [
      [A.owner, "/panel"],
      [A.admin!, "/panel"],
      [A.agent!, "/panel"],
    ] as const) {
      const ok = await api.login(user.email, world.password);
      expect(ok.result.status).toBe(200);
      const body = LoginResponseSchema.parse(envelope(ok.result).data);
      expect(body).toMatchObject({ requiresTwoFactor: false, redirectTo: home });
      for (const name of ["sp_access", "sp_refresh"]) {
        const raw = ok.result.setCookies[name]?.raw ?? "";
        expect(raw, name).toContain("HttpOnly");
        expect(raw, name).toContain("Secure");
        expect(raw, name).toContain("SameSite=Lax");
      }
      expect(JSON.stringify(ok.result.body)).not.toContain(ok.access);
      expect(JSON.stringify(ok.result.body)).not.toContain(ok.refresh);
    }
  });

  test("E2E-04 · L01 · refresh por la API: cookie inválida da 401 con borrado de cookies, y un Origin ajeno da 403", async ({
    api,
    world,
  }) => {
    const { A } = world.tenants;
    const invalid = await api.post("/api/v1/auth/refresh", { cookie: `sp_refresh=${junk()}` });
    expectFail(invalid, 401);
    for (const name of ["sp_access", "sp_refresh"]) {
      expect(invalid.setCookies[name]?.raw, name).toContain("Max-Age=0");
    }
    expectFail(await api.post("/api/v1/auth/refresh"), 401);

    // CSRF: un navegador en otro origen no puede pedir renovar ni cerrar sesion con las cookies del usuario.
    const session = await api.login(A.agent!.email, world.password);
    const foreign = await api.post("/api/v1/auth/refresh", {
      cookie: `sp_refresh=${session.refresh}`,
      headers: { origin: "http://evil.example.com" },
    });
    expect(foreign.status).toBe(403);
    // ...y la sesion NO se rotó: el refresh original sigue sirviendo.
    const still = await api.post("/api/v1/auth/refresh", {
      cookie: `sp_refresh=${session.refresh}`,
    });
    expect(still.status).toBe(200);
  });

  test("E2E-04 · seguridad · la API responde con cabeceras de seguridad y sin pistas de la tecnología", async ({
    api,
  }) => {
    const health = await api.get("/health");
    expect(health.headers["x-content-type-options"]).toBe("nosniff");
    expect(health.headers["x-powered-by"]).toBeUndefined();
    expect(health.headers["strict-transport-security"]).toBeTruthy();
  });
});
