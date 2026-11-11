"use server";

import {
  AcceptInvitationSchema,
  FORGOT_PASSWORD_MESSAGE,
  ForgotPasswordSchema,
  PasswordResetSchema,
} from "@smartprop/shared";
import {
  acceptInvitationRequest,
  forgotPasswordRequest,
  resetPasswordRequest,
} from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { failureResult, MESSAGES } from "../messages";
import type { ActionResult } from "../types/action-result";

const invalid: ActionResult<never> = { ok: false, kind: "validation", message: MESSAGES.checkData };

/** Olvide mi contraseña: la respuesta es siempre la misma, exista o no el email (T8). */
export async function forgotPasswordAction(input: unknown): Promise<ActionResult<string>> {
  const parsed = ForgotPasswordSchema.safeParse(input);
  if (!parsed.success) return invalid;

  const result = await forgotPasswordRequest(parsed.data.email, await authCallContext());
  if (!result.ok) return failureResult("forgot", result.failure);
  return { ok: true, data: FORGOT_PASSWORD_MESSAGE };
}

/** Reseteo con el token de un solo uso del email (vence a los 30 min). Cierra todas las sesiones. */
export async function resetPasswordAction(input: unknown): Promise<ActionResult> {
  const parsed = PasswordResetSchema.safeParse(input);
  if (!parsed.success) return invalid;

  const result = await resetPasswordRequest(parsed.data, await authCallContext());
  if (!result.ok) return failureResult("reset", result.failure);
  return { ok: true, data: null };
}

/** Aceptar la invitacion: crea la cuenta con el nombre y el rol de la invitacion. No abre sesion. */
export async function acceptInvitationAction(input: unknown): Promise<ActionResult> {
  const parsed = AcceptInvitationSchema.safeParse(input);
  if (!parsed.success) return invalid;

  const result = await acceptInvitationRequest(parsed.data, await authCallContext());
  if (!result.ok) return failureResult("invitation", result.failure);
  return { ok: true, data: null };
}
