import { createHash } from "node:crypto";

export interface SingleFlightOptions {
  /** Cuanto se recuerda un resultado ya resuelto (ms). */
  ttlMs: number;
  now?: () => number;
  /** Cantidad maxima de entradas recordadas; protege la memoria. */
  maxEntries?: number;
}

/**
 * Serializa una operacion por clave: mientras una esta en curso, las demas esperan ese mismo resultado.
 * El resultado ya resuelto se recuerda `ttlMs`, porque el navegador manda en paralelo pedidos con el
 * MISMO refresh token viejo y los que llegan despues de la primera renovacion no deben volver a usarlo
 * (la API trata un refresh ya rotado como robo y revoca toda la sesion).
 *
 * Alcance: una instancia del servidor. Entre instancias distintas no hay coordinacion (ver reporte).
 * La clave se guarda como hash: nunca queda el token en claro como clave.
 */
export function createSingleFlight<T>(options: SingleFlightOptions) {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 1000;
  const inflight = new Map<string, Promise<T>>();
  const settled = new Map<string, { value: T; expiresAt: number }>();

  function hash(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }

  function sweep(): void {
    const current = now();
    for (const [key, entry] of settled) {
      if (entry.expiresAt <= current) settled.delete(key);
    }
    while (settled.size > maxEntries) {
      const oldest = settled.keys().next().value;
      if (oldest === undefined) break;
      settled.delete(oldest);
    }
  }

  return {
    /** Ejecuta `task` una sola vez por clave y ventana; `shouldRemember` decide si el resultado se recuerda. */
    run(
      rawKey: string,
      task: () => Promise<T>,
      shouldRemember: (value: T) => boolean = () => true,
    ): Promise<T> {
      const key = hash(rawKey);
      const recent = settled.get(key);
      if (recent && recent.expiresAt > now()) return Promise.resolve(recent.value);

      const pending = inflight.get(key);
      if (pending) return pending;

      const promise = task()
        .then((value) => {
          if (shouldRemember(value)) {
            settled.set(key, { value, expiresAt: now() + options.ttlMs });
            sweep();
          }
          return value;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, promise);
      return promise;
    },
  };
}
