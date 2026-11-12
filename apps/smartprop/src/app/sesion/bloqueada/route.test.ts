import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { COOKIE, readProfile } from "@/lib/auth/cookies";
import { GET } from "./route";

function profileValue(status: string): string {
  const payload = { n: "Ana Pérez", r: "owner", t: { s: "inmobiliaria-mohr", st: status } };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function call(options: { site: string | null; profile?: string }) {
  const headers: Record<string, string> = {};
  if (options.profile) headers.cookie = `${COOKIE.profile}=${options.profile}`;
  if (options.site !== null) headers["sec-fetch-site"] = options.site;
  return GET(
    new NextRequest("http://localhost:3001/smartprop/sesion/bloqueada", {
      headers,
      nextConfig: { basePath: "/smartprop" },
    }),
  );
}

function profileSetCookie(response: Response): string | undefined {
  return response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE.profile}=`));
}

describe("GET /sesion/bloqueada (L12 H2)", () => {
  it.each(["active", "past_due", "site_suspended"])(
    "marca la inmobiliaria como bloqueada aunque sp_profile diga %s y va a la pantalla de pago",
    (status) => {
      const response = call({ site: "same-origin", profile: profileValue(status) });
      expect(response.headers.get("location")).toBe(
        "http://localhost:3001/smartprop/panel/suscripcion",
      );
      const cookie = profileSetCookie(response);
      expect(cookie).toBeDefined();
      const value = /^sp_profile=([^;]*)/.exec(cookie ?? "")?.[1];
      expect(readProfile(value)).toEqual({
        name: "Ana Pérez",
        role: "owner",
        tenant: { slug: "inmobiliaria-mohr", status: "blocked" },
      });
      expect(cookie).toMatch(/HttpOnly/i);
    },
  );

  it("sin perfil: solo redirige, sin fijar cookies", () => {
    const response = call({ site: "none" });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3001/smartprop/panel/suscripcion",
    );
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it.each(["cross-site", "same-site", "bogus", null] as const)(
    "Sec-Fetch-Site=%s: no toca cookies",
    (site) => {
      const response = call({ site, profile: profileValue("active") });
      expect(response.headers.get("location")).toBe("http://localhost:3001/smartprop/panel");
      expect(response.headers.getSetCookie()).toEqual([]);
    },
  );
});
