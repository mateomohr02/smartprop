import type { AuthFailure } from "@/lib/api/server/auth-api";
import type { ActionFailureKind, ActionResult } from "./types/action-result";

/** Pantalla en la que ocurrio el fallo; cambia el texto, nunca revela si una cuenta existe. */
export type AuthScreen = "login" | "twoFactor" | "forgot" | "reset" | "invitation";

/** "15 minutos", "1 minuto", "30 segundos". */
export function formatWait(totalSeconds: number): string {
  const seconds = Math.max(1, Math.ceil(totalSeconds));
  if (seconds < 60) return seconds === 1 ? "1 segundo" : `${seconds} segundos`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? "1 hora" : `${hours} horas`;
}

export const MESSAGES = {
  invalidCredentials: "Email o contraseña incorrectos.",
  invalidCode: "El código es incorrecto o venció. Probá de nuevo.",
  challengeExpired: "La verificación venció. Volvé a ingresar con tu email y contraseña.",
  invalidLink: "El enlace no es válido, venció o ya se usó. Pedí uno nuevo.",
  checkData: "Revisá los datos ingresados.",
  emailTaken: "Ya existe una cuenta con ese email. Ingresá con tu contraseña.",
  // D21.4: no dice en que inmobiliaria esta la cuenta ni da pistas de cual es.
  invitationEmailTaken:
    "Ya existe una cuenta con ese email en SmartProp y no se puede crear una segunda cuenta con él. Pedile a quien te invitó que te reinvite con otro email. Si la cuenta es tuya, ingresá con tu contraseña.",
  lockEnded: "Ya pasó la espera. Volvé a ingresar con tu email y contraseña.",
  unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
  locked: (seconds: number) => `Demasiados intentos. Probá de nuevo en ${formatWait(seconds)}.`,
} as const;

/** Mensaje de interfaz para un fallo de la API en una pantalla dada. */
export function messageFor(screen: AuthScreen, failure: AuthFailure): string {
  switch (failure.kind) {
    case "locked":
      return MESSAGES.locked(failure.retryAfterSeconds ?? 900);
    case "unavailable":
      return MESSAGES.unavailable;
    case "conflict":
      return screen === "invitation" ? MESSAGES.invitationEmailTaken : MESSAGES.emailTaken;
    case "validation":
      return screen === "reset" || screen === "invitation"
        ? MESSAGES.invalidLink
        : MESSAGES.checkData;
    case "invalid":
      if (screen === "twoFactor") return MESSAGES.invalidCode;
      if (screen === "reset" || screen === "invitation") return MESSAGES.invalidLink;
      return MESSAGES.invalidCredentials;
  }
}

export function failureResult(screen: AuthScreen, failure: AuthFailure): ActionResult<never> {
  const kind: ActionFailureKind = failure.kind;
  return {
    ok: false,
    kind,
    message: messageFor(screen, failure),
    ...(failure.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: failure.retryAfterSeconds }
      : {}),
  };
}
