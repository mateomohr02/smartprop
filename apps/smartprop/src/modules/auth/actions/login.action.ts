"use server";

import { LoginSchema, ROLE_HOME_PATHS } from "@smartprop/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ROUTES, type Area } from "@/config/routes";
import { loginRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { writeCookies } from "@/lib/auth/cookies";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { failureResult, MESSAGES } from "../messages";
import type { ActionResult } from "../types/action-result";

/**
 * Paso 1 del login (L12). Si la contrasena es correcta: fija las cookies que devuelve la API y redirige
 * (2FA para el superadmin, su area para el resto). Los argumentos del navegador son datos no confiables:
 * se vuelven a validar aca. Solo retorna cuando hay un error que mostrar.
 */
export async function loginAction(input: unknown, next: string | null): Promise<ActionResult> {
  const parsed = LoginSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, kind: "validation", message: MESSAGES.checkData };
  }

  const result = await loginRequest(parsed.data, await authCallContext());
  if (!result.ok) return failureResult("login", result.failure);

  writeCookies(await cookies(), result.cookies);

  const { data } = result;
  if (data.requiresTwoFactor) {
    const safe = sanitizeNext(next, "admin");
    redirect(safe ? `${ROUTES.twoFactor}?next=${encodeURIComponent(safe)}` : ROUTES.twoFactor);
  }

  const area: Area = ROLE_HOME_PATHS[data.session.role] === ROUTES.adminHome ? "admin" : "panel";
  redirect(sanitizeNext(next, area) ?? data.redirectTo);
}
