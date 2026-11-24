import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  NO_ACCOUNTS,
  describeAccounts,
  readAccounts,
  resolveAccounts,
  sendsReal,
  type DemoAccounts,
} from "./accounts.js";
import { deleteDemoFolders, demoFolderPrefix } from "./cloudinary.js";
import { portsFor } from "./config.js";
import { apiEnv, cloudinaryEnv, emailEnv, inheritedToUnset, siteEnv, workerEnv } from "./env.js";
import { demoGoogleAccounts } from "./google.js";
import { DEMO_REAL_TENANT, sitePortOf, userEmail } from "./seed-db.js";
import { REAL_SITE, demoSiteConfig } from "./sitecfg.js";
import { newState, newTenantState } from "./state.js";

/** Valores de prueba armados en runtime (no son credenciales ni direcciones de nadie). */
const v = (name: string): string => ["valor", "de", "prueba", name].join("-");
const KEY = v("resend");
const FROM = "avisos@remitente.example.com";
const ADMIN = "Admin.Real@Ejemplo.example.org";
const AGENT = "agente.real@ejemplo.example.org";

const RESEND_VARS = {
  RESEND_API_KEY: KEY,
  EMAIL_FALLBACK_FROM_ADDRESS: FROM,
  EMAIL_ALLOWED_RECIPIENTS: ` ${ADMIN}, ${AGENT} ,,${ADMIN.toLowerCase()}`,
};
const CLOUD_VARS = {
  CLOUDINARY_CLOUD_NAME: v("nube"),
  CLOUDINARY_API_KEY: v("clave"),
  CLOUDINARY_API_SECRET: v("secreto"),
};
const USER_VARS = { DEMO_REAL_ADMIN_EMAIL: ADMIN, DEMO_REAL_AGENT_EMAIL: AGENT };

describe("cuentas reales de la demo (D30): que se usa y que falta", () => {
  it("sin variables todo es falso y no hay avisos de faltantes", () => {
    expect(resolveAccounts({})).toEqual(NO_ACCOUNTS);
    expect(NO_ACCOUNTS).toMatchObject({
      resend: null,
      cloudinary: null,
      realUsers: null,
      resendMissing: [],
      cloudinaryMissing: [],
      realUsersMissing: [],
    });
  });

  it("Resend real solo con la clave, el remitente y la lista: normaliza la lista (minusculas, sin repetidos)", () => {
    const a = resolveAccounts(RESEND_VARS);
    expect(a.resend).toEqual({
      apiKey: KEY,
      fromAddress: FROM,
      allowedRecipients: [ADMIN.toLowerCase(), AGENT],
    });
    expect(a.resendMissing).toEqual([]);
  });

  it("si falta alguna de las tres, Resend queda falso y el aviso nombra la que falta (sin valores)", () => {
    for (const name of Object.keys(RESEND_VARS)) {
      const { [name]: _gone, ...rest } = RESEND_VARS as Record<string, string>;
      const a = resolveAccounts(rest);
      expect(a.resend).toBeNull();
      expect(a.resendMissing).toEqual([name]);
    }
  });

  it("una lista con una entrada que no es un email deja Resend falso sin repetir la entrada", () => {
    const bad = v("no-es-email");
    const a = resolveAccounts({ ...RESEND_VARS, EMAIL_ALLOWED_RECIPIENTS: `${AGENT},${bad}` });
    expect(a.resend).toBeNull();
    expect(a.resendMissing.join(" ")).toMatch(/EMAIL_ALLOWED_RECIPIENTS/);
    expect(a.resendMissing.join(" ")).not.toContain(bad);
  });

  it("Cloudinary real con las tres (y el preset si esta); con menos, falso y nombra las que faltan", () => {
    expect(resolveAccounts(CLOUD_VARS).cloudinary).toEqual({
      cloudName: CLOUD_VARS.CLOUDINARY_CLOUD_NAME,
      apiKey: CLOUD_VARS.CLOUDINARY_API_KEY,
      apiSecret: CLOUD_VARS.CLOUDINARY_API_SECRET,
    });
    expect(
      resolveAccounts({ ...CLOUD_VARS, CLOUDINARY_UPLOAD_PRESET: v("preset") }).cloudinary
        ?.uploadPreset,
    ).toBe(v("preset"));
    const partial = resolveAccounts({ CLOUDINARY_CLOUD_NAME: v("nube") });
    expect(partial.cloudinary).toBeNull();
    expect(partial.cloudinaryMissing).toEqual(["CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
  });

  it("la inmobiliaria real pide las dos direcciones, distintas y validas; si no, no se crea y se dice cual falta", () => {
    expect(resolveAccounts(USER_VARS).realUsers).toEqual({
      adminEmail: ADMIN.toLowerCase(),
      agentEmail: AGENT,
    });
    const onlyAdmin = resolveAccounts({ DEMO_REAL_ADMIN_EMAIL: ADMIN });
    expect(onlyAdmin.realUsers).toBeNull();
    expect(onlyAdmin.realUsersMissing).toEqual(["DEMO_REAL_AGENT_EMAIL"]);
    const same = resolveAccounts({ ...USER_VARS, DEMO_REAL_AGENT_EMAIL: ADMIN.toUpperCase() });
    expect(same.realUsers).toBeNull();
    expect(same.realUsersMissing.join(" ")).toMatch(/DEMO_REAL_AGENT_EMAIL/);
    expect(resolveAccounts({ ...USER_VARS, DEMO_REAL_ADMIN_EMAIL: "nada" }).realUsers).toBeNull();
  });

  it("sendsReal: solo las direcciones de la lista salen por Resend real (sin distinguir mayusculas)", () => {
    const a = resolveAccounts({ ...RESEND_VARS, ...USER_VARS });
    expect(sendsReal(a, ADMIN.toUpperCase())).toBe(true);
    expect(sendsReal(a, "dueno@demo-real.example.com")).toBe(false);
    expect(sendsReal(NO_ACCOUNTS, AGENT)).toBe(false);
  });

  it("readAccounts lee el archivo local (export, comillas, comentarios) y sin archivo todo es falso", () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-accounts-"));
    try {
      const file = join(dir, ".env.local");
      expect(readAccounts(file)).toEqual(NO_ACCOUNTS);
      writeFileSync(
        file,
        [
          "# cuentas",
          `export RESEND_API_KEY="${KEY}"`,
          `EMAIL_FALLBACK_FROM_ADDRESS=${FROM} # remitente`,
          `EMAIL_ALLOWED_RECIPIENTS='${AGENT}'`,
          `CLOUDINARY_CLOUD_NAME=${CLOUD_VARS.CLOUDINARY_CLOUD_NAME}`,
          "DATABASE_URL=postgres://no-me-leas",
        ].join("\r\n"),
      );
      const a = readAccounts(file);
      expect(a.resend?.allowedRecipients).toEqual([AGENT]);
      expect(a.cloudinary).toBeNull();
      expect(a.cloudinaryMissing).toEqual(["CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("el resumen de consola dice REAL/FALSO y nombres de variables, nunca valores ni direcciones", () => {
    const all = resolveAccounts({ ...RESEND_VARS, ...CLOUD_VARS, ...USER_VARS });
    const text = describeAccounts(all).join("\n");
    expect(text).toMatch(/Resend: REAL/);
    expect(text).toMatch(/Cloudinary: REAL/);
    expect(text).toMatch(/Prueba Real: SI/);
    const partial = describeAccounts(
      resolveAccounts({ RESEND_API_KEY: KEY, CLOUDINARY_API_KEY: v("clave") }),
    ).join("\n");
    expect(partial).toMatch(/Resend: FALSO/);
    expect(partial).toMatch(
      /falta en apps\/api\/\.env\.local: EMAIL_FALLBACK_FROM_ADDRESS, EMAIL_ALLOWED_RECIPIENTS/,
    );
    expect(partial).toMatch(/Cloudinary: FALSO/);
    expect(partial).toMatch(/CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_SECRET/);
    const secrets = [KEY, FROM, ADMIN, ADMIN.toLowerCase(), AGENT, ...Object.values(CLOUD_VARS)];
    for (const secret of secrets) {
      expect(text).not.toContain(secret);
      expect(partial).not.toContain(secret);
    }
  });
});

describe("entorno de la demo con cuentas reales (D30)", () => {
  const state = newState(7100);
  const real: DemoAccounts = resolveAccounts({ ...RESEND_VARS, ...CLOUD_VARS });

  it("sin cuentas: emails por el fake de Resend (Mailpit) y Cloudinary falso, como antes", () => {
    const worker = workerEnv(state);
    expect(worker.RESEND_API_BASE_URL).toBe("http://127.0.0.1:7104/resend");
    expect(worker.EMAIL_ALLOWED_RECIPIENTS).toBeUndefined();
    expect(worker.EMAIL_LOCAL_BASE_URL).toBeUndefined();
    expect(worker.CLOUDINARY_API_BASE_URL).toBe("http://127.0.0.1:7104/cloudinary");
    const api = apiEnv(state);
    expect(api.CLOUDINARY_API_BASE_URL).toContain("127.0.0.1");
    expect(api.CLOUDINARY_DELIVERY_BASE_URL).toBe("https://res.cloudinary.fake");
  });

  it("con Resend real el worker recibe la clave, el remitente, la lista y la entrega local; nunca la URL falsa de Resend", () => {
    const env = emailEnv(state, real);
    expect(env).toEqual({
      RESEND_API_KEY: KEY,
      EMAIL_FALLBACK_FROM_ADDRESS: FROM,
      EMAIL_ALLOWED_RECIPIENTS: `${ADMIN.toLowerCase()},${AGENT}`,
      EMAIL_LOCAL_BASE_URL: "http://127.0.0.1:7104/resend",
    });
    expect(workerEnv(state, real).RESEND_API_BASE_URL).toBeUndefined();
  });

  it("en modo real el hijo no hereda del shell las URLs de fakes; en modo falso no se quita nada", () => {
    expect(inheritedToUnset(real, "worker")).toEqual(
      expect.arrayContaining(["RESEND_API_BASE_URL", "EMAIL_SENDER", "CLOUDINARY_API_BASE_URL"]),
    );
    expect(inheritedToUnset(real, "api")).toEqual([
      "CLOUDINARY_API_BASE_URL",
      "CLOUDINARY_DELIVERY_BASE_URL",
    ]);
    expect(inheritedToUnset(NO_ACCOUNTS, "worker")).toEqual([]);
  });

  it("invariante: la clave real de Resend nunca va sin la lista de destinatarios permitidos", () => {
    for (const accounts of [NO_ACCOUNTS, real, resolveAccounts(CLOUD_VARS)]) {
      const env = workerEnv(state, accounts);
      if (env.RESEND_API_KEY === KEY) {
        expect(env.EMAIL_ALLOWED_RECIPIENTS).toBeTruthy();
        expect(env.EMAIL_LOCAL_BASE_URL).toBeTruthy();
      }
    }
    // Una clave sola (faltan remitente y lista) deja todo en Mailpit: la clave ni se pasa.
    const onlyKey = workerEnv(state, resolveAccounts({ RESEND_API_KEY: KEY }));
    expect(JSON.stringify(onlyKey)).not.toContain(KEY);
  });

  it("con Cloudinary real la API y el worker usan las URLs del proveedor; el preset solo va a la API", () => {
    const withPreset = resolveAccounts({ ...CLOUD_VARS, CLOUDINARY_UPLOAD_PRESET: v("preset") });
    const api = apiEnv(state, null, withPreset);
    expect(api).toMatchObject({
      CLOUDINARY_CLOUD_NAME: CLOUD_VARS.CLOUDINARY_CLOUD_NAME,
      CLOUDINARY_API_KEY: CLOUD_VARS.CLOUDINARY_API_KEY,
      CLOUDINARY_API_SECRET: CLOUD_VARS.CLOUDINARY_API_SECRET,
      CLOUDINARY_UPLOAD_PRESET: v("preset"),
    });
    expect(api.CLOUDINARY_API_BASE_URL).toBeUndefined();
    expect(api.CLOUDINARY_DELIVERY_BASE_URL).toBeUndefined();
    const worker = cloudinaryEnv(state, withPreset, "worker");
    expect(worker.CLOUDINARY_UPLOAD_PRESET).toBeUndefined();
    expect(worker.CLOUDINARY_API_BASE_URL).toBeUndefined();
  });

  it("el sitio recibe el nombre PUBLICO de la nube real en runtime; el secreto nunca llega al sitio", () => {
    const state3 = newState(7100);
    state3.tenants.real = newTenantState();
    const env = siteEnv(state3, "real", real);
    expect(env.CLOUDINARY_CLOUD_NAME).toBe(CLOUD_VARS.CLOUDINARY_CLOUD_NAME);
    expect(env.NEXT_PUBLIC_SITE_URL).toBe("http://real.localhost:7106");
    expect(JSON.stringify(env)).not.toContain(CLOUD_VARS.CLOUDINARY_API_SECRET);
    expect(env.TENANT_ID).toBe(state3.tenants.real.id);
  });

  it("la inmobiliaria real tiene su puerto y su sitio, y entra en CORS, la revalidacion y las cuentas de Google falso", () => {
    expect(portsFor(7100).siteReal).toBe(7106);
    expect(sitePortOf("real", portsFor(7100))).toBe(7106);
    expect(() => siteEnv(state, "real")).toThrow();
    const withReal = newState(7100);
    withReal.tenants.real = newTenantState();
    expect(apiEnv(withReal).CORS_ORIGINS).toContain("real.localhost:7106");
    expect(apiEnv(state).CORS_ORIGINS).not.toContain("real.localhost");
    const map = JSON.parse(workerEnv(withReal).DEMO_REVALIDATE_MAP ?? "{}") as Record<
      string,
      string
    >;
    expect(map[DEMO_REAL_TENANT.domain]).toBe("http://127.0.0.1:7106");
    expect(Object.keys(JSON.parse(workerEnv(state).DEMO_REVALIDATE_MAP ?? "{}"))).toHaveLength(5); // norte, sur, SmartProp y (D44) Costa Norte y Altos del Valle
    const owner = userEmail(DEMO_REAL_TENANT.slug, "owner");
    expect(owner).toMatch(/@demo-real\.example\.com$/);
    expect(demoGoogleAccounts(withReal).map((a) => a.email)).toContain(owner);
    expect(demoGoogleAccounts(state).map((a) => a.email)).not.toContain(owner);
    expect(demoSiteConfig(REAL_SITE).brand.name).toBe("Inmobiliaria Prueba Real");
  });

  it("el estado local no guarda direcciones: solo banderas de los pasos", () => {
    const withReal = newState(7100);
    withReal.tenants.real = newTenantState();
    withReal.steps.realInviteAdmin = true;
    // La unica direccion del estado es la del superadmin de ejemplo (`@demo.example.com`): ninguna de DEMO_REAL_*.
    const emails = JSON.stringify(withReal).match(/[\w.+-]+@[\w.-]+/g);
    expect(emails).toEqual([withReal.superadmin.email]);
  });
});

describe("limpieza de Cloudinary real en demo:reset (D30)", () => {
  const cloud = resolveAccounts(CLOUD_VARS).cloudinary!;
  const ID_A = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
  const ID_B = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";

  const respond = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status });

  it("el prefijo es smartprop/<uuid>/ completo; un id que no es UUID no arma ningun prefijo", () => {
    expect(demoFolderPrefix(ID_A.toUpperCase())).toBe(`smartprop/${ID_A}/`);
    for (const bad of ["", "smartprop", "../x", "3f2b8a2e", `${ID_A}/../otro`]) {
      expect(demoFolderPrefix(bad)).toBeNull();
    }
  });

  it("borra solo por esos prefijos, con DELETE a la Admin API, y cuenta lo borrado (con paginas)", async () => {
    const calls: { url: string; method: string }[] = [];
    const fetchImpl = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      const first = calls.length === 1;
      return Promise.resolve(
        respond(
          first
            ? { deleted: { a: "deleted", b: "deleted" }, partial: true, next_cursor: "c1" }
            : { deleted: { c: "deleted", d: "not_found" }, partial: false },
        ),
      );
    }) as unknown as typeof fetch;
    const result = await deleteDemoFolders(cloud, [ID_A], fetchImpl);
    expect(result).toEqual({ deleted: 3, failedFolders: 0 });
    expect(calls.map((c) => c.method)).toEqual(["DELETE", "DELETE"]);
    for (const call of calls) {
      const url = new URL(call.url);
      expect(url.origin).toBe("https://api.cloudinary.com");
      expect(url.pathname).toBe(`/v1_1/${CLOUD_VARS.CLOUDINARY_CLOUD_NAME}/resources/image/upload`);
      expect(url.searchParams.get("prefix")).toBe(`smartprop/${ID_A}/`);
    }
    expect(new URL(calls[1]?.url ?? "").searchParams.get("next_cursor")).toBe("c1");
  });

  it("un id invalido se omite sin llamar; un rechazo se cuenta sin lanzar ni repetir credenciales", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(respond({ error: v("detalle") }, 401)));
    const result = await deleteDemoFolders(
      cloud,
      ["no-es-uuid", ID_A, ID_B],
      fetchImpl as unknown as typeof fetch,
    );
    expect(result).toEqual({ deleted: 0, failedFolders: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(2); // el invalido no llama
    expect(JSON.stringify(result)).not.toContain(CLOUD_VARS.CLOUDINARY_API_SECRET);
  });
});
