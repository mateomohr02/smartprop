import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv } from "@/config/env";
import { ROUTES } from "@/config/routes";
import { googleLoginEnabled } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { appRedirect } from "@/lib/auth/app-redirect";
import { COOKIE, writeCookies } from "@/lib/auth/cookies";

export const dynamic = "force-dynamic";

/** Vida de la cookie del `binding`: lo que tarda una persona en elegir su cuenta de Google (igual que `sp_google` de la API). */
const BINDING_MAX_AGE_SECONDS = 600;

/**
 * D28 · inicio del login con Google. El boton del login apunta ACA, no a la API. Genera el `binding` (32 bytes aleatorios),
 * lo guarda en la cookie httpOnly `sp_google_bind` de ESTE navegador y manda a la API `GET /auth/google/start?bh=<sha256(binding)>`.
 * La API guarda `bh` dentro del ticket firmado y el canje exige el `binding` original (ver `/sesion/google`): asi el ticket
 * solo sirve en el navegador que inicio el flujo (anti login CSRF). Solo viaja el hash, nunca el `binding`.
 */
export async function GET() {
  if (!(await googleLoginEnabled(await authCallContext()))) {
    return appRedirect(`${ROUTES.login}?error=google`);
  }
  const binding = randomBytes(32).toString("base64url");
  const bh = createHash("sha256").update(binding).digest("base64url");
  const start = new URL(`${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/auth/google/start`);
  start.searchParams.set("bh", bh);
  const response = NextResponse.redirect(start);
  writeCookies(response.cookies, [
    { name: COOKIE.googleBind, value: binding, maxAge: BINDING_MAX_AGE_SECONDS },
  ]);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
