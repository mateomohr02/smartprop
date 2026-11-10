import "server-only";

/** Lo que se firma en cada request sitio -> API (docs/arquitectura.md, limite 2: HMAC por tenant + timestamp). */
export interface SigningInput {
  method: string;
  /** Ruta con prefijo y query, tal cual se envia. */
  path: string;
  /** Cuerpo serializado ("" si no hay). */
  body: string;
  tenantId: string;
  /** Epoch en milisegundos, tomado del reloj del servidor del sitio. */
  timestamp: number;
}

/** Punto de extension de la firma. Devuelve los headers de autenticacion a agregar al request. */
export interface RequestSigner {
  sign(input: SigningInput): Record<string, string>;
}

/**
 * TODO(M4): implementar la firma HMAC-SHA256 con la clave HMAC del tenant (recibida por constructor desde `getServerEnv()`),
 * sobre metodo + ruta + timestamp + hash del cuerpo + tenantId, y definir los nombres de header junto con la API.
 *
 * En M0 falla cerrado: nunca se envia un request sin firma y esta clase no lee la clave.
 */
export function createStubSigner(): RequestSigner {
  return {
    sign() {
      throw new Error("Firma HMAC sitio -> API no implementada (pendiente M4)");
    },
  };
}
