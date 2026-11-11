"use server";

import { TotpVerifySchema } from "@smartprop/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifyTwoFactorRequest } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { COOKIE, writeCookies } from "@/lib/auth/cookies";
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
  if (!result.ok) return failureResult("twoFactor", result.failure);

  writeCookies(jar, result.cookies);
  redirect(sanitizeNext(next, "admin") ?? result.data.redirectTo);
}
