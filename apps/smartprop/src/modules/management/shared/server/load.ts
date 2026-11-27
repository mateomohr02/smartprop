import "server-only";
import { ApiError } from "@/lib/api/errors";

/**
 * Lectura de la gestion desde un Server Component. El fallo conserva `code` para distinguir `FEATURE_NOT_AVAILABLE`
 * (el modulo esta apagado: estado "sin feature", no un error) de un 403 de rol o de un 5xx.
 */
export type Loaded<T> = { ok: true; data: T } | { ok: false; statusCode: number; code?: string };

/** Atrapa solo los errores de la API: un redirect (sesion, pago) tiene que seguir de largo. */
export async function load<T>(read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        statusCode: error.statusCode,
        ...(error.code ? { code: error.code } : {}),
      };
    }
    throw error;
  }
}

/** El modulo esta apagado para la inmobiliaria (403 `FEATURE_NOT_AVAILABLE`). */
export function isFeatureOff(result: Loaded<unknown>): boolean {
  return !result.ok && result.statusCode === 403 && result.code === "FEATURE_NOT_AVAILABLE";
}
