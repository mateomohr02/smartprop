import { decodeBase32, totpCode, totpStep } from "../../../apps/api/src/shared/crypto/index.js";

/**
 * Codigo TOTP valido para el secreto sembrado. El E2E no mueve el reloj de la API (corre con reloj del
 * sistema): calcula el codigo del paso actual (o de otro, `offsetSteps`) con el secreto de la corrida.
 * Un desplazamiento >= 2 pasos cae fuera de la ventana de +-1 que acepta la API: sirve de codigo incorrecto.
 */
export function totpFor(secretBase32: string, offsetSteps = 0, nowMs = Date.now()): string {
  return totpCode(decodeBase32(secretBase32), totpStep(nowMs) + offsetSteps);
}
