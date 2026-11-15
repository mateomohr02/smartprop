import { createHmac } from "node:crypto";
import { expect, test } from "../fixtures";
import type { TestDb } from "../support/db";

/**
 * E2E-11 (parte API real, M10-03): `POST /public/commercial-inquiries` de la API REAL de la corrida (Postgres real con
 * RLS, Turnstile y email falsos), llamado como lo llama el servidor de SmartProp: con la IP del visitante FIRMADA
 * (`X-SP-Client-*`, HMAC con `SMARTPROP_SERVER_SECRET`). El formulario del navegador va contra la API falsa del sitio
 * comercial (`e2e-11-sitio-comercial`); aqui se prueba el contrato real que el sitio llamara en produccion.
 *
 * Ramas del formulario comercial (M10-02): 201 · 401 sin IP firmada · honeypot (200 simulado) · Turnstile invalido (200
 * simulado) · Cloudflare caido (503) · 422 (sin consentimiento, campos de mas, tenantId) · 429 por IP (sexto envio).
 * Cada rama verifica su efecto en datos y que las inmobiliarias A y B no cambian (la consulta comercial es global, sin
 * `tenantId`).
 */
const PATH = "/api/v1/public/commercial-inquiries";
const PERSON = { name: "Lucia Qa Comercial", email: "lucia.qa@example.com" } as const;

function signed(secret: string, ip: string, timestamp?: number): Record<string, string> {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  return {
    "x-sp-client-ip": ip,
    "x-sp-client-ts": String(ts),
    "x-sp-client-sig": createHmac("sha256", secret)
      .update(`${ip}\n${String(ts)}`)
      .digest("hex"),
  };
}

// Valor del Turnstile falso de las pruebas (el fake distingue valido, invalido y caido por el sufijo).
const fakeCaptcha = (kind: "valid" | "invalid" | "unavailable"): string => `fake-turnstile-${kind}`;

const body = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...PERSON,
  phone: "",
  message: "Hola, quiero conocer los planes de SmartProp para mi inmobiliaria.",
  consent: true,
  consentTextVersion: 1,
  website: "",
  turnstileToken: fakeCaptcha("valid"),
  ...overrides,
});

/** Huella barata de una inmobiliaria: filas por tabla de tenant que una consulta comercial jamas debe tocar. */
async function footprint(db: TestDb, tenantId: string): Promise<string> {
  const parts: number[] = [];
  for (const table of ["Contact", "Lead", "OutboxJob", "AuditLog", "User", "Property", "Listing"]) {
    parts.push(await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [tenantId]));
  }
  return parts.join("/");
}

const inquiries = (db: TestDb, email: string) =>
  db.rows<Record<string, unknown>>(`SELECT * FROM "CommercialInquiry" WHERE "email" = $1`, [email]);

test.describe("E2E-11 · contacto comercial contra la API real", () => {
  test("201: guarda la consulta global, encola UN aviso con solo ids y no toca a A ni a B", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const email = `ok-${clientIp}@example.com`;
    const before = [
      await footprint(db, world.tenants.A.id),
      await footprint(db, world.tenants.B.id),
    ];
    const res = await request.post(`${apiUrl}${PATH}`, {
      headers: signed(world.secrets.smartpropServer, clientIp),
      data: body({ email }),
    });
    expect(res.status()).toBe(201);
    expect(res.headers()["cache-control"]).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ data: { received: true } });
    expect(JSON.stringify(await res.json())).not.toContain(email);

    const [row] = await inquiries(db, email);
    expect(row).toMatchObject({ name: PERSON.name, consentTextVersion: 1, anonymizedAt: null });
    expect(row).not.toHaveProperty("tenantId");
    const jobs = await db.rows<{ payload: Record<string, unknown>; tenantId: string | null }>(
      `SELECT "payload","tenantId" FROM "OutboxJob"
       WHERE "type" = 'admin_alert' AND "payload"->>'inquiryId' = $1`,
      [String(row!.id)],
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.tenantId).toBeNull();
    // Outbox, auditoria y registro de errores: ids, nunca datos personales.
    const everywhere = JSON.stringify([
      jobs,
      await db.rows(`SELECT * FROM "AuditLog" WHERE "tenantId" IS NULL`),
      await db.rows(`SELECT * FROM "ErrorLog"`),
    ]);
    expect(everywhere).not.toContain(email);
    expect(everywhere).not.toContain(PERSON.name);
    expect([
      await footprint(db, world.tenants.A.id),
      await footprint(db, world.tenants.B.id),
    ]).toEqual(before);
  });

  test("401 sin la IP firmada por el servidor de SmartProp: sin headers, firma ajena, vencida o IP alterada; X-Forwarded-For no la reemplaza", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const email = `noauth-${clientIp}@example.com`;
    const ok = signed(world.secrets.smartpropServer, clientIp);
    const cases: Array<[string, Record<string, string>]> = [
      ["sin headers", {}],
      ["firma con otra clave", signed("o".repeat(40), clientIp)],
      [
        "firma vencida",
        signed(world.secrets.smartpropServer, clientIp, Math.floor(Date.now() / 1000) - 3600),
      ],
      ["IP cambiada despues de firmar", { ...ok, "x-sp-client-ip": "198.51.100.9" }],
      ["solo X-Forwarded-For", { "x-forwarded-for": clientIp }],
    ];
    for (const [label, headers] of cases) {
      const res = await request.post(`${apiUrl}${PATH}`, { headers, data: body({ email }) });
      expect(res.status(), label).toBe(401);
    }
    expect(await inquiries(db, email)).toEqual([]);
  });

  test("honeypot lleno: 200 simulado con el MISMO cuerpo que el exito y no se guarda nada", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const headers = signed(world.secrets.smartpropServer, clientIp);
    const real = await request.post(`${apiUrl}${PATH}`, {
      headers,
      data: body({ email: `real-${clientIp}@example.com` }),
    });
    const email = `bot-${clientIp}@example.com`;
    const bot = await request.post(`${apiUrl}${PATH}`, {
      headers,
      data: body({ email, website: "http://spam.example" }),
    });
    expect(bot.status()).toBe(200);
    expect(await bot.json()).toEqual(await real.json());
    expect(await inquiries(db, email)).toEqual([]);
  });

  test("Turnstile: token invalido -> 200 simulado sin guardar; Cloudflare caido -> 503 con Retry-After sin guardar", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const headers = signed(world.secrets.smartpropServer, clientIp);
    const invalid = `inv-${clientIp}@example.com`;
    const res = await request.post(`${apiUrl}${PATH}`, {
      headers,
      data: body({ email: invalid, turnstileToken: fakeCaptcha("invalid") }),
    });
    expect(res.status()).toBe(200);
    expect(await inquiries(db, invalid)).toEqual([]);

    const down = `down-${clientIp}@example.com`;
    const unavailable = await request.post(`${apiUrl}${PATH}`, {
      headers,
      data: body({ email: down, turnstileToken: fakeCaptcha("unavailable") }),
    });
    expect(unavailable.status()).toBe(503);
    expect(unavailable.headers()["retry-after"]).toBeDefined();
    expect(await inquiries(db, down)).toEqual([]);
  });

  test("422 estricto: sin consentimiento, email invalido, campos de mas y tenantId del cuerpo", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const headers = signed(world.secrets.smartpropServer, clientIp);
    const email = `bad-${clientIp}@example.com`;
    const invalid: Array<[string, Record<string, unknown>]> = [
      ["sin consentimiento", { consent: false }],
      ["email invalido", { email: "no-es-un-email" }],
      ["mensaje corto", { message: "hola" }],
      ["campo de mas", { role: "superadmin" }],
      ["tenantId del cuerpo", { tenantId: world.tenants.A.id }],
    ];
    for (const [label, extra] of invalid) {
      const res = await request.post(`${apiUrl}${PATH}`, {
        headers,
        data: body({ email, ...extra }),
      });
      expect(res.status(), label).toBe(422);
    }
    expect(await inquiries(db, email)).toEqual([]);
  });

  test("429 por IP verificada: el sexto envio de la hora, con Retry-After; otra IP no se afecta", async ({
    request,
    apiUrl,
    world,
    db,
    clientIp,
  }) => {
    const headers = signed(world.secrets.smartpropServer, clientIp);
    for (let i = 1; i <= 5; i += 1) {
      const res = await request.post(`${apiUrl}${PATH}`, {
        headers,
        data: body({ email: `rate${String(i)}-${clientIp}@example.com` }),
      });
      expect(res.status(), `envio ${String(i)}`).toBe(201);
    }
    const sixthEmail = `rate6-${clientIp}@example.com`;
    const sixth = await request.post(`${apiUrl}${PATH}`, {
      headers,
      data: body({ email: sixthEmail }),
    });
    expect(sixth.status()).toBe(429);
    expect(Number(sixth.headers()["retry-after"])).toBeGreaterThan(0);
    expect(await inquiries(db, sixthEmail)).toEqual([]);

    const otherIp = `${clientIp.split(".").slice(0, 3).join(".")}.250`;
    const other = await request.post(`${apiUrl}${PATH}`, {
      headers: signed(world.secrets.smartpropServer, otherIp),
      data: body({ email: `other-${clientIp}@example.com` }),
    });
    expect(other.status()).toBe(201);
  });
});
