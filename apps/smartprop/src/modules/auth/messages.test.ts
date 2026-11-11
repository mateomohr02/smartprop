import { describe, expect, it } from "vitest";
import { failureResult, formatWait, messageFor, MESSAGES } from "./messages";

describe("formatWait", () => {
  it.each([
    [1, "1 segundo"],
    [30, "30 segundos"],
    [60, "1 minuto"],
    [61, "2 minutos"],
    [900, "15 minutos"],
    [3600, "1 hora"],
    [7300, "3 horas"],
  ])("%i s -> %s", (seconds, text) => {
    expect(formatWait(seconds)).toBe(text);
  });
});

describe("mensajes de error", () => {
  it("el login nunca distingue 'no existe el email' de 'contraseña mala' ni de cuenta deshabilitada", () => {
    const wrongPassword = messageFor("login", { kind: "invalid" });
    expect(wrongPassword).toBe(MESSAGES.invalidCredentials);
    expect(wrongPassword.toLowerCase()).not.toMatch(/existe|registrad|no encontr|deshabilit/);
  });

  it("el bloqueo muestra la espera del Retry-After", () => {
    expect(messageFor("login", { kind: "locked", retryAfterSeconds: 900 })).toBe(
      "Demasiados intentos. Probá de nuevo en 15 minutos.",
    );
  });

  it("el 2FA y los enlaces tienen su propio mensaje", () => {
    expect(messageFor("twoFactor", { kind: "invalid" })).toBe(MESSAGES.invalidCode);
    expect(messageFor("reset", { kind: "validation" })).toBe(MESSAGES.invalidLink);
    expect(messageFor("invitation", { kind: "invalid" })).toBe(MESSAGES.invalidLink);
    expect(messageFor("login", { kind: "validation" })).toBe(MESSAGES.checkData);
  });

  it("red caida o 5xx: mensaje de servicio, sin detalles", () => {
    expect(messageFor("login", { kind: "unavailable" })).toBe(MESSAGES.unavailable);
  });

  it("failureResult conserva retryAfterSeconds solo cuando existe", () => {
    expect(failureResult("login", { kind: "locked", retryAfterSeconds: 60 })).toMatchObject({
      ok: false,
      kind: "locked",
      retryAfterSeconds: 60,
    });
    expect(failureResult("login", { kind: "invalid" })).not.toHaveProperty("retryAfterSeconds");
  });
});
