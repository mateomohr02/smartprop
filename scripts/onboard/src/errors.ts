/**
 * Errores del script. Los mensajes los escribe el codigo (nunca se copia el cuerpo de una respuesta ni una
 * URL con credenciales): lo que se guarda en `OnboardingRun` y se imprime no lleva secretos ni datos personales.
 */

/** Uso incorrecto del comando o entorno incompleto (exit 2). Nada se ejecuto. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Fallo de un paso con codigo estable (`VERCEL_RATE_LIMITED`). Reintentable salvo que el mensaje diga lo contrario. */
export class StepError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StepError";
    this.code = code;
  }
}

/** Fallo de una integracion externa: solo el servicio, la operacion y el estado HTTP, nunca el cuerpo. */
export class IntegrationError extends StepError {
  readonly service: string;
  readonly status: number | null;
  constructor(service: string, operation: string, status: number | null, code?: string) {
    const suffix = status === null ? "sin respuesta" : `HTTP ${String(status)}`;
    super(
      code ??
        `${service.toUpperCase()}_${status !== null && status >= 500 ? "UNAVAILABLE" : "FAILED"}`,
      `${service}: fallo ${operation} (${suffix})`,
    );
    this.name = "IntegrationError";
    this.service = service;
    this.status = status;
  }
}

const CONTROL = /\p{Cc}/gu;

/** Mensaje apto para `OnboardingRun.steps[].errorMessage`: una linea, sin caracteres de control, hasta 300. */
export function safeMessage(message: string): string {
  return message.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Convierte cualquier error en `{ code, message }` apto para guardar. Un error desconocido solo aporta su clase. */
export function toStepFailure(error: unknown): { code: string; message: string } {
  if (error instanceof StepError) return { code: error.code, message: safeMessage(error.message) };
  const name = error instanceof Error ? error.name : "Error";
  return {
    code: "UNEXPECTED_ERROR",
    message: safeMessage(`Error inesperado (${name}); revise el registro del proceso`),
  };
}
