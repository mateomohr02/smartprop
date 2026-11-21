import type { SessionDto } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import {
  clearSessionCookies,
  cookieOptions,
  lockCookie,
  lockRemainingSeconds,
  COOKIE,
  mergeCookieHeader,
  parseApiSetCookies,
  profileCookie,
  readProfile,
  writeCookies,
} from "./cookies";

// Valores armados en runtime: los literales con forma de token los marca gitleaks.
const accessValue = ["a", "b", "c"].join("") + ".".concat("d".repeat(8));
const refreshValue = "r".repeat(43);

describe("parseApiSetCookies", () => {
  it("lee nombre, valor y Max-Age de las tres cookies de la API e ignora el Path de la API", () => {
    const parsed = parseApiSetCookies([
      `sp_access=${accessValue}; Max-Age=900; Path=/; HttpOnly; Secure; SameSite=Lax`,
      `sp_refresh=${refreshValue}; Max-Age=2592000; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax`,
    ]);
    expect(parsed).toEqual([
      { name: "sp_access", value: accessValue, maxAge: 900 },
      { name: "sp_refresh", value: refreshValue, maxAge: 2592000 },
    ]);
  });

  it("Max-Age=0 o valor vacio borra la cookie", () => {
    const parsed = parseApiSetCookies([
      "sp_access=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly",
      `sp_2fa=${refreshValue}; Max-Age=0; Path=/api/v1/auth/login/2fa`,
    ]);
    expect(parsed.map((c) => c.maxAge)).toEqual([0, 0]);
    expect(writeTo(parsed)[0]).toMatchObject({ value: "", maxAge: 0 });
  });

  it("descarta cookies desconocidas y valores no permitidos", () => {
    expect(
      parseApiSetCookies([
        "otra=1; Max-Age=10",
        "sp_access=con espacio y ;; raro; Max-Age=10",
        "sp_refresh",
      ]),
    ).toEqual([]);
  });
});

function writeTo(cookies: ReturnType<typeof parseApiSetCookies>) {
  const written: { name: string; value: string; maxAge: number }[] = [];
  writeCookies({ set: (init) => written.push(init) }, cookies);
  return written;
}

describe("cookieOptions", () => {
  it("httpOnly, Secure, SameSite=Lax y Path de SmartProp (no el de la API)", () => {
    expect(cookieOptions(COOKIE.access, 900)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/smartprop",
      maxAge: 900,
    });
    expect(cookieOptions(COOKIE.refresh, 100).path).toBe("/smartprop");
  });

  it("el desafio 2FA solo viaja en las pantallas de login", () => {
    expect(cookieOptions(COOKIE.challenge, 300).path).toBe("/smartprop/ingresar");
    // D28: el binding del login con Google solo viaja a /sesion/google (y /sesion/google/inicio).
    expect(cookieOptions(COOKIE.googleBind, 600)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/smartprop/sesion/google",
      maxAge: 600,
    });
  });

  it("nunca deja un maxAge negativo", () => {
    expect(cookieOptions(COOKIE.access, -5).maxAge).toBe(0);
  });
});

describe("writeCookies / clearSessionCookies", () => {
  it("al cerrar sesion borra las seis cookies con las mismas banderas", () => {
    const written = writeTo(clearSessionCookies());
    expect(written.map((c) => c.name).sort()).toEqual(
      ["sp_2fa", "sp_2fa_lock", "sp_access", "sp_profile", "sp_refresh", "sp_renewed"].sort(),
    );
    for (const cookie of written) {
      expect(cookie).toMatchObject({ value: "", maxAge: 0, httpOnly: true, secure: true });
    }
  });
});

describe("perfil de pantalla", () => {
  const session: SessionDto = {
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      tenantId: "22222222-2222-4222-8222-222222222222",
      role: "owner",
      email: "ana@example.test",
      name: "Ana Pérez",
      isActive: true,
    },
    tenant: {
      id: "22222222-2222-4222-8222-222222222222",
      slug: "inmobiliaria-mohr",
      timezone: "America/Argentina/Buenos_Aires",
      status: "past_due",
    },
    role: "owner",
  };

  it("hace ida y vuelta, sin email ni ids", () => {
    const cookie = profileCookie(session, 1000);
    expect(cookie.maxAge).toBe(1000);
    const decoded = Buffer.from(cookie.value, "base64url").toString("utf8");
    expect(decoded).not.toContain("ana@example.test");
    expect(decoded).not.toContain("2222");
    // La zona horaria sale de GET /session, no de la cookie de perfil.
    expect(decoded).not.toContain("Buenos_Aires");
    expect(readProfile(cookie.value)).toEqual({
      name: "Ana Pérez",
      role: "owner",
      tenant: { slug: "inmobiliaria-mohr", status: "past_due" },
    });
  });

  it("una cookie anterior con zona horaria (`z`) sigue siendo valida y la ignora", () => {
    const old = Buffer.from(
      JSON.stringify({
        n: "Ana",
        r: "owner",
        t: { s: "mohr", st: "active" },
        z: "America/Cordoba",
      }),
    ).toString("base64url");
    expect(readProfile(old)).toEqual({
      name: "Ana",
      role: "owner",
      tenant: { slug: "mohr", status: "active" },
    });
  });

  it("una cookie anterior (sin zona horaria) sigue siendo valida", () => {
    const legacy = Buffer.from(
      JSON.stringify({ n: "Ana", r: "owner", t: { s: "mohr", st: "active" } }),
    ).toString("base64url");
    expect(readProfile(legacy)).toEqual({
      name: "Ana",
      role: "owner",
      tenant: { slug: "mohr", status: "active" },
    });
  });

  it("rechaza una cookie manipulada o ajena", () => {
    expect(readProfile(undefined)).toBeNull();
    expect(readProfile("no-es-base64-json")).toBeNull();
    expect(readProfile(Buffer.from('{"r":"root"}').toString("base64url"))).toBeNull();
  });
});

describe("mergeCookieHeader", () => {
  it("reemplaza, agrega y quita cookies del pedido", () => {
    const merged = mergeCookieHeader("a=1; sp_access=viejo; sp_refresh=viejo2", [
      { name: "sp_access", value: "nuevo", maxAge: 900 },
      { name: "sp_profile", value: "p", maxAge: 100 },
      { name: "sp_refresh", value: "", maxAge: 0 },
    ]);
    expect(merged).toBe("a=1; sp_access=nuevo; sp_profile=p");
  });

  it("acepta un pedido sin cookies", () => {
    expect(mergeCookieHeader(null, [{ name: "sp_access", value: "x", maxAge: 5 }])).toBe(
      "sp_access=x",
    );
  });
});

describe("bloqueo temporal del 2FA", () => {
  it("la marca dura la espera, vive solo en las pantallas de login y calcula el tiempo restante", () => {
    const now = 1_700_000_000_000;
    const cookie = lockCookie(300, now);
    expect(cookie).toEqual({ name: "sp_2fa_lock", value: "1700000300", maxAge: 300 });
    expect(cookieOptions(COOKIE.lock, 300).path).toBe("/smartprop/ingresar");
    expect(lockRemainingSeconds(cookie.value, now + 100_000)).toBe(200);
    expect(lockRemainingSeconds(cookie.value, now + 400_000)).toBe(0);
  });

  it("valores ausentes o mal formados no cuentan como bloqueo", () => {
    for (const raw of [undefined, "", "abc", "-5", "1e9", "9".repeat(20)]) {
      expect(lockRemainingSeconds(raw, 0)).toBe(0);
    }
  });

  it("el cierre de sesion tambien borra la marca", () => {
    expect(clearSessionCookies().map((c) => c.name)).toContain("sp_2fa_lock");
  });
});
