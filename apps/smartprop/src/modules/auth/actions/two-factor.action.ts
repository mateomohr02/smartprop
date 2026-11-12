"use server";

import { TotpVerifySchema } from "@smartprop/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifyTwoFactorRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { COOKIE, lockCookie, writeCookies } from "@/lib/auth/cookies";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { failureResult, MESSAGES } from "../messages";
import type { ActionResult } from "../types/action-result";

/**
 * Paso 2 del login del superadmin: codigo TOTP de 6 digitos + el desafio de la cookie `sp_2fa`.
 * Sin desafio (vencio o nunca hubo) no se llama a la API: hay que volver al paso 1.
 */
export async function verifyTwoFactorAction(
  input: unknown,
  next: string | null,
): Promise<ActionResult> {
  const parsed = TotpVerifySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, kind: "validation", message: parsed.error.issues[0]?.message ?? "" };
  }

  const jar = await cookies();
  const challenge = jar.get(COOKIE.challenge)?.value;
  if (!challenge) {
    return { ok: false, kind: "expired", message: MESSAGES.challengeExpired };
  }

  const result = await verifyTwoFactorRequest(parsed.data.code, challenge, await authCallContext());
  if (!result.ok) {
    // El 401 trae el `sp_2fa` nuevo para reintentar (o lo borra). Solo se aplica esa cookie: un error
    // nunca fija ni borra otra cosa de la sesion.
    const challengeCookies = (result.failure.cookies ?? []).filter(
      (cookie) => cookie.name === COOKIE.challenge,
    );
    writeCookies(jar, challengeCookies);
    const cleared = challengeCookies.some((cookie) => cookie.maxAge <= 0);
    if (cleared && result.failure.kind === "invalid") {
      // Desafio gastado y sin reemplazo (10.o fallo, o desafio ya usado): hay que volver a la contrasena.
      return { ok: false, kind: "expired", message: MESSAGES.challengeExpired };
    }
    if (result.failure.kind === "locked") {
      // La API borra el desafio al bloquear. Sin esta marca, /ingresar/2fa lo tomaria por "vencido" y
      // mostraria el login, perdiendo el aviso de espera. Solo lleva el fin del bloqueo: ni token ni datos.
      writeCookies(jar, [lockCookie(result.failure.retryAfterSeconds ?? 300, Date.now())]);
    }
    return failureResult("twoFactor", result.failure);
  }

  writeCookies(jar, result.cookies);
  redirect(sanitizeNext(next, "admin") ?? result.data.redirectTo);
}
