import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "../fixtures";
import { createApi, envelope } from "../support/api";
import { loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import { leadFingerprint } from "../support/leads";
import { dataOf, publicCall } from "../support/site-api";
import { seedListing, siteUrlOf, uniqueTitle, type SeededListing } from "../support/site";
import type { World } from "../support/world";

/**
 * E2E-01 · L03 · una prueba por RAMA del diagrama «Envío de una consulta desde el sitio» y por regla de deduplicación
 * (FUN-01, FUN-03, FUN-04), contra el sitio REAL de A (su `POST /api/leads` firma y reenvia a la API), la API real y
 * Postgres con RLS. Verifica siempre el EFECTO EN DATOS (contacto, lead, actividad, consentimiento, outbox,
 * `MetricRejection`) y que el tenant B no cambio. Las ramas de email (aviso, confirmacion, remitente, XSS, reintento) estan
 * en `e2e-01-emails-mailpit`; el formulario en pantalla (5 estados, Turnstile diferido, axe, movil) en
 * `e2e-01-sitio-formulario`.
 *
 * Corre en el proyecto `catalogo` (despues del resto): ninguna otra prueba escribe contactos ni leads de B mientras tanto,
 * asi que la huella de B es exacta. Cada prueba usa su IP de visitante (`clientIp`) y datos unicos.
 *
 * Ramas de L03: bot (honeypot, Turnstile invalido o ausente → 200 simulado y se cuenta) · Cloudflare caido (503, no se
 * cuenta) · validacion (422) · 429 «limitado» (por contacto y por IP de visitante) · contacto nuevo · contacto existente con
 * lead abierto de la misma publicacion / de otra / cerrado (won, lost) · consentimiento con la version del texto.
 */
const TOKENS = {
  valid: "fake-turnstile-valid",
  invalid: "fake-turnstile-invalid",
  unavailable: "fake-turnstile-unavailable",
} as const;

const uniqueEmail = (label: string): string => `${label}-${randomUUID().slice(0, 8)}@example.com`;
/** Movil argentino valido y unico (la deduplicacion por telefono no debe cruzarse con otras pruebas). */
function uniqueMobile(): { local: string; e164: string } {
  const n = String(4_000_000 + Math.floor(Math.random() * 4_999_999));
  return { local: `+54 9 343 ${n}`, e164: `+549343${n}` };
}

async function privacyVersion(request: APIRequestContext, world: World): Promise<number> {
  const reply = await publicCall(request, world, { path: "/site", signWith: "A", declare: "A" });
  return dataOf<{ legal: { privacy: { version: number } } }>(reply).legal.privacy.version;
}

interface Form {
  name?: string;
  email?: string;
  phone?: string;
  message?: string;
  listingId?: string;
  consent?: boolean;
  consentTextVersion?: number;
  website?: string;
  turnstileToken?: string;
  [extra: string]: unknown;
}

const form = (version: number, input: Form): Form => ({
  name: "Persona Ficticia",
  locale: "es",
  consent: true,
  consentTextVersion: version,
  website: "",
  turnstileToken: TOKENS.valid,
  ...input,
});

interface SiteReply {
  status: number;
  retryAfter: number | null;
  state: { status: string; reason?: string; retryAfterSeconds?: number | null };
}

async function submit(request: APIRequestContext, ip: string, data: Form): Promise<SiteReply> {
  const response = await request.post(`${siteUrlOf("A")}/api/leads`, {
    headers: { "x-real-ip": ip },
    data,
  });
  const body = (await response.json()) as { state: SiteReply["state"] };
  const retry = response.headers()["retry-after"];
  return {
    status: response.status(),
    retryAfter: retry === undefined ? null : Number(retry),
    state: body.state,
  };
}

interface LeadRow {
  id: string;
  status: string;
  listingId: string | null;
  source: string;
  contactId: string;
}

/** Leads de un contacto identificado por email o telefono normalizado dentro de UN tenant. */
const leadsOf = (db: TestDb, tenantId: string, by: { email?: string; phone?: string }) =>
  db.rows<LeadRow>(
    `SELECT l."id", l."status", l."listingId", l."source", l."contactId"
       FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" AND c."tenantId" = l."tenantId"
      WHERE l."tenantId" = $1 AND (c."emailNorm" = $2 OR c."phoneE164" = $3)
      ORDER BY l."createdAt", l."id"`,
    [tenantId, by.email ?? null, by.phone ?? null],
  );

const contactsOf = (db: TestDb, tenantId: string, by: { email?: string; phone?: string }) =>
  db.rows<{ id: string; email: string | null; phone: string | null; name: string }>(
    `SELECT "id","emailNorm" AS "email","phoneE164" AS "phone","name" FROM "Contact"
      WHERE "tenantId" = $1 AND ("emailNorm" = $2 OR "phoneE164" = $3) ORDER BY "createdAt","id"`,
    [tenantId, by.email ?? null, by.phone ?? null],
  );

const activitiesOf = (db: TestDb, leadId: string) =>
  db.rows<{ type: string; body: string | null }>(
    `SELECT "type","body" FROM "LeadActivity" WHERE "leadId" = $1 ORDER BY "createdAt","id"`,
    [leadId],
  );

const emailJobsOf = (db: TestDb, leadId: string) =>
  db.rows<{ template: string; status: string; payload: Record<string, unknown> }>(
    `SELECT "payload"->>'template' AS "template", "status", "payload" FROM "OutboxJob"
      WHERE "type" = 'email' AND "payload"->>'leadId' = $1 ORDER BY "createdAt","id"`,
    [leadId],
  );

const rejections = (db: TestDb, tenantId: string, reason: string): Promise<number> =>
  db
    .one<{ n: string }>(
      `SELECT coalesce(sum("count"), 0)::text AS n FROM "MetricRejection"
        WHERE "tenantId" = $1 AND "reason" = $2`,
      [tenantId, reason],
    )
    .then((row) => Number(row.n));

/** Todo lo que B tiene del CRM y su cola de email (B no recibe nada de A). */
const crmOf = async (db: TestDb, tenantId: string): Promise<string> => {
  const counts: number[] = [];
  for (const table of ["Contact", "Lead", "LeadActivity", "Consent", "Visit"])
    counts.push(await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [tenantId]));
  return (
    JSON.stringify(counts) +
    String(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'email'`, [
        tenantId,
      ]),
    )
  );
};

test.describe("E2E-01 · L03 · ramas de la consulta", () => {
  // Serial: los contadores de MetricRejection y la huella de B son del tenant entero (las pruebas se miden entre si).
  test.describe.configure({ mode: "serial", timeout: 60_000 });
  let listing: SeededListing;
  let other: SeededListing;
  let ownerToken = "";
  let version = 0;

  test.beforeAll(async ({ playwright, world, db }) => {
    const request = await playwright.request.newContext();
    const api = createApi(playwright);
    listing = await seedListing({ api, world, db }, "A", { title: uniqueTitle("Casa L03 uno") });
    other = await seedListing({ api, world, db }, "A", { title: uniqueTitle("Casa L03 dos") });
    ownerToken = await loginAs(api, world, world.tenants.A.owner);
    version = await privacyVersion(request, world);
    await request.dispose();
  });

  test("L03 · contacto nuevo (201): Contact con telefono E.164, Lead new de la publicacion, actividad `inquiry`, Consent con la version del texto y dos jobs de email solo con IDs; B no cambia", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("nuevo");
    const mobile = uniqueMobile();
    const bBefore = await crmOf(db, world.tenants.B.id);
    const reply = await submit(
      request,
      clientIp,
      form(version, {
        name: "Maria Nueva",
        email,
        phone: mobile.local,
        message: "¿Sigue disponible?",
        listingId: listing.listingId,
      }),
    );
    expect(reply.status).toBe(200);
    expect(reply.state.status).toBe("success");

    const contacts = await contactsOf(db, world.tenants.A.id, { email });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ email, phone: mobile.e164, name: "Maria Nueva" });
    const leads = await leadsOf(db, world.tenants.A.id, { email });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      status: "new",
      listingId: listing.listingId,
      source: "form",
      contactId: contacts[0]!.id,
    });
    const activities = await activitiesOf(db, leads[0]!.id);
    expect(activities.map((a) => a.type)).toEqual(["inquiry"]);
    expect(activities[0]!.body).toBe("¿Sigue disponible?");
    const consent = await db.one<{ textVersion: number; acceptedAt: Date }>(
      `SELECT "textVersion","acceptedAt" FROM "Consent" WHERE "tenantId" = $1 AND "contactId" = $2`,
      [world.tenants.A.id, contacts[0]!.id],
    );
    expect(consent.textVersion).toBe(version);
    expect(Math.abs(Date.now() - consent.acceptedAt.getTime())).toBeLessThan(120_000);

    // Dos jobs (aviso a la inmobiliaria + confirmacion) con SOLO ids: ni nombre, ni email, ni telefono, ni mensaje.
    const jobs = await emailJobsOf(db, leads[0]!.id);
    expect(jobs.map((job) => job.template).sort()).toEqual([
      "lead_new",
      "lead_visitor_confirmation",
    ]);
    const serialized = JSON.stringify(jobs.map((job) => job.payload));
    for (const secret of [email, mobile.e164, "Maria", "disponible"])
      expect(serialized, `el outbox no guarda ${secret}`).not.toContain(secret);
    expect(Object.keys(jobs[0]!.payload).sort()).toEqual(["activityId", "leadId", "template"]);

    expect(await crmOf(db, world.tenants.B.id), "B no cambio").toBe(bBefore);
  });

  test("L03 · contacto existente + lead ABIERTO de la misma publicacion: la 2.ª consulta se suma al mismo lead (actividad nueva, aviso nuevo, SIN segunda confirmacion) y el contacto no se modifica", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("abierto");
    const first = await submit(
      request,
      clientIp,
      form(version, { name: "Primera Vez", email, listingId: listing.listingId }),
    );
    expect(first.status).toBe(200);
    const [lead] = await leadsOf(db, world.tenants.A.id, { email });
    const again = await submit(
      request,
      clientIp,
      form(version, {
        name: "Otro Nombre",
        email: email.toUpperCase(),
        listingId: listing.listingId,
        message: "Una consulta mas",
      }),
    );
    expect(again.status).toBe(200);

    const leads = await leadsOf(db, world.tenants.A.id, { email });
    expect(leads, "un solo lead abierto").toHaveLength(1);
    expect(leads[0]!.id).toBe(lead!.id);
    const contacts = await contactsOf(db, world.tenants.A.id, { email });
    expect(contacts, "un solo contacto (email normalizado a minusculas)").toHaveLength(1);
    expect(contacts[0]!.name, "un contacto existente no se modifica").toBe("Primera Vez");
    expect((await activitiesOf(db, lead!.id)).map((a) => a.type)).toEqual(["inquiry", "inquiry"]);
    const jobs = (await emailJobsOf(db, lead!.id)).map((job) => job.template).sort();
    expect(jobs, "avisos: uno por consulta; confirmacion: solo la del primer contacto").toEqual([
      "lead_new",
      "lead_new",
      "lead_visitor_confirmation",
    ]);
  });

  test("L03 · contacto existente + OTRA publicacion: lead nuevo del mismo contacto; la consulta general es otro lead", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("otra");
    for (const listingId of [listing.listingId, other.listingId, undefined]) {
      const reply = await submit(
        request,
        clientIp,
        form(version, { email, ...(listingId ? { listingId } : {}) }),
      );
      expect(reply.status).toBe(200);
    }
    expect(await contactsOf(db, world.tenants.A.id, { email }), "un solo contacto").toHaveLength(1);
    const leads = await leadsOf(db, world.tenants.A.id, { email });
    expect(leads.map((lead) => lead.listingId).sort()).toEqual(
      [listing.listingId, other.listingId, null].sort(),
    );
    expect(new Set(leads.map((lead) => lead.contactId)).size).toBe(1);
  });

  test("L03 · lead CERRADO (won / lost): una consulta nueva de la misma persona y publicacion crea un lead nuevo (el cerrado no se reabre) y vuelve a confirmar", async ({
    request,
    api,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("cerrado");
    await submit(request, clientIp, form(version, { email, listingId: listing.listingId }));
    const [first] = await leadsOf(db, world.tenants.A.id, { email });
    const lost = await api.post(`/api/v1/leads/${first!.id}/transition`, {
      token: ownerToken,
      data: { to: "lost", lostReason: "price" },
    });
    expect(lost.status, JSON.stringify(lost.body)).toBe(200);
    const second = await submit(
      request,
      clientIp,
      form(version, { email, listingId: listing.listingId }),
    );
    expect(second.status).toBe(200);
    let leads = await leadsOf(db, world.tenants.A.id, { email });
    expect(leads.map((lead) => lead.status)).toEqual(["lost", "new"]);
    expect((await emailJobsOf(db, leads[1]!.id)).map((j) => j.template).sort()).toEqual([
      "lead_new",
      "lead_visitor_confirmation",
    ]);

    // Ganado: el mismo camino (new → contacted → negotiating → won).
    for (const to of ["contacted", "negotiating", "won"]) {
      const step = await api.post(`/api/v1/leads/${leads[1]!.id}/transition`, {
        token: ownerToken,
        data: { to },
      });
      expect(step.status, `${to}: ${JSON.stringify(step.body)}`).toBe(200);
    }
    const third = await submit(
      request,
      clientIp,
      form(version, { email, listingId: listing.listingId }),
    );
    expect(third.status).toBe(200);
    leads = await leadsOf(db, world.tenants.A.id, { email });
    expect(leads.map((lead) => lead.status)).toEqual(["lost", "won", "new"]);
    // El lead cerrado no recibio la actividad: sigue como estaba.
    const wonActivities = await activitiesOf(db, leads[1]!.id);
    expect(wonActivities.filter((a) => a.type === "inquiry")).toHaveLength(1);
  });

  test("FUN-03 · deduplicacion: el email manda sobre el telefono (otro telefono = mismo contacto, sin modificarlo) y sin email las variantes del movil AR (+549, con espacios, 0343 15…) son UN contacto", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("dedup");
    const mobileA = uniqueMobile();
    const mobileB = uniqueMobile();
    await submit(request, clientIp, form(version, { email, phone: mobileA.local }));
    await submit(request, clientIp, form(version, { email, phone: mobileB.local }));
    const byEmail = await contactsOf(db, world.tenants.A.id, { email });
    expect(byEmail, "email prioritario: mismo contacto").toHaveLength(1);
    expect(byEmail[0]!.phone, "no se pisa el telefono del contacto existente").toBe(mobileA.e164);

    // Solo telefono: cuatro formas de escribir el MISMO movil de Parana/Cordoba (area 343).
    const m = uniqueMobile();
    const subscriber = m.e164.slice("+549343".length);
    const variants = [m.e164, m.local, `0343 15 ${subscriber}`, `(0343) 15-${subscriber}`];
    for (const phone of variants) {
      const reply = await submit(
        request,
        clientIp,
        form(version, { name: "Solo Telefono", phone }),
      );
      expect(reply.status, phone).toBe(200);
    }
    const byPhone = await contactsOf(db, world.tenants.A.id, { phone: m.e164 });
    expect(
      byPhone,
      "las variantes del telefono AR son un solo contacto (+549 canonico)",
    ).toHaveLength(1);
    expect(byPhone[0]!.phone).toBe(m.e164);
    const leads = await leadsOf(db, world.tenants.A.id, { phone: m.e164 });
    expect(leads, "una sola consulta general abierta").toHaveLength(1);
    expect((await activitiesOf(db, leads[0]!.id)).filter((a) => a.type === "inquiry")).toHaveLength(
      variants.length,
    );
  });

  test("L03 · bot: honeypot lleno y token de Turnstile invalido o ausente responden 200 IDENTICO al exito, no guardan nada y se cuentan en MetricRejection (A); B no cambia", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const A = world.tenants.A.id;
    const cases: [string, Form, string][] = [
      [
        "honeypot",
        form(version, { email: uniqueEmail("hp"), website: "http://spam.example" }),
        "lead_honeypot",
      ],
      [
        "turnstile invalido",
        form(version, { email: uniqueEmail("ti"), turnstileToken: TOKENS.invalid }),
        "lead_turnstile",
      ],
    ];
    const bBefore = await crmOf(db, world.tenants.B.id);
    for (const [label, data, reason] of cases) {
      const before = await rejections(db, A, reason);
      const reply = await submit(request, clientIp, data);
      expect(reply.status, label).toBe(200);
      expect(reply.state.status, `${label}: el bot ve exito`).toBe("success");
      expect(
        await contactsOf(db, A, { email: String(data.email) }),
        `${label}: no se guarda`,
      ).toEqual([]);
      await expect
        .poll(() => rejections(db, A, reason), { message: `${label}: se cuenta (${reason})` })
        .toBe(before + 1);
    }
    // Sin token el SITIO ni siquiera reenvia (el schema lo exige): error de validacion en el formulario, no un exito simulado
    // (el 200 simulado para un token AUSENTE al hablar directo con la API lo cubre `leads-public.int`).
    const noToken = form(version, { email: uniqueEmail("nt") });
    delete noToken.turnstileToken;
    const missing = await submit(request, clientIp, noToken);
    expect(missing.status).toBe(422);
    expect(await contactsOf(db, A, { email: String(noToken.email) })).toEqual([]);
    expect(await crmOf(db, world.tenants.B.id)).toBe(bBefore);
  });

  test("L03 · Cloudflare caido (Turnstile no responde): 503 `unavailable` con el respaldo de WhatsApp, no se guarda y NO se cuenta como rechazo", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const A = world.tenants.A.id;
    const email = uniqueEmail("cf");
    const before = {
      turnstile: await rejections(db, A, "lead_turnstile"),
      honeypot: await rejections(db, A, "lead_honeypot"),
    };
    const reply = await submit(
      request,
      clientIp,
      form(version, { email, turnstileToken: TOKENS.unavailable }),
    );
    expect(reply.status).toBe(503);
    expect(reply.state).toMatchObject({ status: "error", reason: "unavailable" });
    expect(await contactsOf(db, A, { email })).toEqual([]);
    expect(await rejections(db, A, "lead_turnstile")).toBe(before.turnstile);
    expect(await rejections(db, A, "lead_honeypot")).toBe(before.honeypot);
  });

  test("L03 · validacion (422): sin email ni telefono, consentimiento sin marcar, texto de consentimiento que no es el vigente, publicacion inexistente o de otro tenant; nada se guarda", async ({
    request,
    api,
    db,
    world,
    clientIp,
  }) => {
    const A = world.tenants.A.id;
    const listingOfB = await seedListing({ api, world, db }, "B", {
      title: uniqueTitle("Casa de B"),
    });
    const base = await db.count(`SELECT 1 FROM "Lead" WHERE "tenantId" = $1`, [A]);
    const bBefore = await crmOf(db, world.tenants.B.id);
    const email = uniqueEmail("val");
    const cases: [string, Form, string | null][] = [
      ["sin email ni telefono", form(version, { name: "Sin Contacto" }), null],
      ["consent sin marcar", form(version, { email, consent: false }), "consent"],
      [
        "otra version del texto",
        form(version, { email, consentTextVersion: version + 1 }),
        "consentTextVersion",
      ],
      ["publicacion inexistente", form(version, { email, listingId: randomUUID() }), "listingId"],
      [
        "publicacion de OTRO tenant",
        form(version, { email, listingId: listingOfB.listingId }),
        "listingId",
      ],
    ];
    const messages: string[] = [];
    for (const [label, data, field] of cases) {
      const reply = await submit(request, clientIp, data);
      expect(reply.status, label).toBe(422);
      expect(reply.state.status, label).toBe("error");
      if (field) {
        const text = JSON.stringify(reply.state);
        expect(text, `${label}: marca el campo ${field}`).toContain(field);
      }
      if (field === "listingId") messages.push(JSON.stringify(reply.state));
    }
    expect(
      messages[0],
      "inexistente y de otro tenant: la MISMA respuesta (sin oraculo de existencia)",
    ).toBe(messages[1]);
    expect(await db.count(`SELECT 1 FROM "Lead" WHERE "tenantId" = $1`, [A])).toBe(base);
    expect(await contactsOf(db, A, { email })).toEqual([]);
    expect(await crmOf(db, world.tenants.B.id), "B no cambio").toBe(bBefore);
  });

  test("L03 · el tenant lo decide la firma: `tenantId`, `role` o `status` del cuerpo se ignoran y el lead es de A; la IP del visitante es obligatoria (sin ella 503) y nunca se guarda", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("tenant");
    const reply = await submit(
      request,
      clientIp,
      form(version, {
        email,
        tenantId: world.tenants.B.id,
        status: "won",
        source: "manual_office",
      }),
    );
    expect(reply.status).toBe(200);
    expect(await leadsOf(db, world.tenants.B.id, { email })).toEqual([]);
    const [lead] = await leadsOf(db, world.tenants.A.id, { email });
    expect(lead).toMatchObject({ status: "new", source: "form" });

    // Sin IP del visitante el sitio no puede firmar el pedido: no se salta el limite por visitante.
    const noIp = await request.post(`${siteUrlOf("A")}/api/leads`, {
      headers: { "x-real-ip": "" },
      data: form(version, { email: uniqueEmail("sinip") }),
    });
    expect(noIp.status()).toBe(503);
    // La IP usada no esta en NINGUNA fila del lead (se usa solo en memoria).
    const hits = await db.rows<{ t: string }>(
      `SELECT 'Lead' AS t FROM "Lead" l WHERE to_jsonb(l)::text LIKE '%' || $1 || '%'
       UNION ALL SELECT 'Contact' FROM "Contact" c WHERE to_jsonb(c)::text LIKE '%' || $1 || '%'
       UNION ALL SELECT 'LeadActivity' FROM "LeadActivity" a WHERE to_jsonb(a)::text LIKE '%' || $1 || '%'
       UNION ALL SELECT 'Consent' FROM "Consent" s WHERE to_jsonb(s)::text LIKE '%' || $1 || '%'`,
      [clientIp],
    );
    expect(hits, "la IP del visitante no se guarda").toEqual([]);
  });

  test("L03 · 429 «limitado»: el 6.º envio de la misma persona en una hora (por contacto) y el 11.º de la misma IP (por visitante) responden 429 con Retry-After, no guardan y se cuentan; el envio del contacto anterior no se pierde", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const A = world.tenants.A.id;
    const email = uniqueEmail("limite");
    const ok: SiteReply[] = [];
    for (let i = 0; i < 5; i++) ok.push(await submit(request, clientIp, form(version, { email })));
    expect(ok.map((reply) => reply.status)).toEqual([200, 200, 200, 200, 200]);
    const before = await rejections(db, A, "lead_rate_limited");
    const limited = await submit(request, clientIp, form(version, { email }));
    expect(limited.status).toBe(429);
    expect(limited.state.status).toBe("rate_limited");
    expect(limited.retryAfter).toBeGreaterThan(0);
    expect(limited.state.retryAfterSeconds).toBeGreaterThan(0);
    const [lead] = await leadsOf(db, A, { email });
    expect(
      (await activitiesOf(db, lead!.id)).filter((a) => a.type === "inquiry"),
      "las 5 consultas anteriores se guardaron; la limitada no",
    ).toHaveLength(5);
    // El acumulador del 429 descarga por tenant cada pocos segundos: se espera la condicion, no un tiempo.
    await expect
      .poll(() => rejections(db, A, "lead_rate_limited"), { timeout: 20_000 })
      .toBeGreaterThan(before);

    // Por IP de visitante: otra persona cada vez, misma IP (5 ya gastados arriba: a la 10.ª total corta).
    let ipLimited: SiteReply | undefined;
    for (let i = 0; i < 8 && !ipLimited; i++) {
      const reply = await submit(
        request,
        clientIp,
        form(version, { email: uniqueEmail(`ip${i}`) }),
      );
      if (reply.status === 429) ipLimited = reply;
      else expect(reply.status).toBe(200);
    }
    expect(ipLimited, "la IP del visitante tiene tope por hora").toBeDefined();
    expect(ipLimited!.retryAfter).toBeGreaterThan(0);
  });

  test("L03 · ninguna consulta cambia el estado del lead ni toca otro tenant: la huella del lead de A solo gana actividades; la de B (todos sus leads) no cambia", async ({
    request,
    api,
    db,
    world,
    clientIp,
  }) => {
    const ownerB = await loginAs(api, world, world.tenants.B.owner);
    const lead = await api.post("/api/v1/leads", {
      token: ownerB,
      data: { source: "manual_phone", name: "Lead de B", phone: uniqueMobile().e164 },
    });
    expect(lead.status).toBe(201);
    const bLeadId = (envelope(lead).data as { id: string }).id;
    const before = await leadFingerprint(db, world.tenants.B.id, bLeadId);
    const bCrm = await crmOf(db, world.tenants.B.id);
    const email = uniqueEmail("aislado");
    await submit(request, clientIp, form(version, { email, listingId: listing.listingId }));
    expect(await leadFingerprint(db, world.tenants.B.id, bLeadId)).toBe(before);
    expect(await crmOf(db, world.tenants.B.id)).toBe(bCrm);
    // Las filas del visitante son solo de A (RLS + tenantId de la firma).
    for (const table of ["Contact", "Lead", "LeadActivity", "Consent"]) {
      expect(
        await db.count(
          `SELECT 1 FROM "${table}" t WHERE t."tenantId" <> $1 AND to_jsonb(t)::text LIKE '%' || $2 || '%'`,
          [world.tenants.A.id, email],
        ),
        `${table}: el email del visitante no esta en otro tenant`,
      ).toBe(0);
    }
  });
  // ULTIMA: escribe a proposito en B (la huella de B de las demas pruebas ya se comparo).
  test("FUN-04 · el MISMO email consulta en A y en B: dos contactos, dos leads y dos consentimientos independientes (cada uno en su tenant); lo de uno no se ve en el otro", async ({
    request,
    db,
    world,
    clientIp,
  }) => {
    const email = uniqueEmail("dos-tenants");
    const versionB = dataOf<{ legal: { privacy: { version: number } } }>(
      await publicCall(request, world, { path: "/site", signWith: "B", declare: "B" }),
    ).legal.privacy.version;
    const toB = await request.post(`${siteUrlOf("B")}/api/leads`, {
      headers: { "x-real-ip": clientIp },
      data: form(versionB, { name: "Nombre en B", email }),
    });
    expect(toB.status()).toBe(200);
    const toA = await submit(request, clientIp, form(version, { name: "Nombre en A", email }));
    expect(toA.status).toBe(200);

    const inA = await contactsOf(db, world.tenants.A.id, { email });
    const inB = await contactsOf(db, world.tenants.B.id, { email });
    expect([inA.length, inB.length]).toEqual([1, 1]);
    expect(inA[0]!.id).not.toBe(inB[0]!.id);
    expect([inA[0]!.name, inB[0]!.name]).toEqual(["Nombre en A", "Nombre en B"]);
    expect((await leadsOf(db, world.tenants.A.id, { email })).length).toBe(1);
    expect((await leadsOf(db, world.tenants.B.id, { email })).length).toBe(1);
    for (const tenantId of [world.tenants.A.id, world.tenants.B.id])
      expect(
        await db.count(
          `SELECT 1 FROM "Consent" WHERE "tenantId" = $1 AND "contactId" IN (SELECT "id" FROM "Contact" WHERE "tenantId" = $1 AND "emailNorm" = $2)`,
          [tenantId, email],
        ),
      ).toBe(1);
  });
});
